import { randomBytes } from "node:crypto";
import { compileCalendar, planUnits, shiftPlan, toDayNumber, type CompiledCalendar, type PlanItem, type ShiftConflict } from "@planrail/schedule";
import type { Db } from "./db";
import { AppError } from "./errors";
import { parseWorkDays } from "./templates";

export type ItemDto = { unitId: string; title: string; startDate: string; dueDate: string; locked: boolean; done: boolean };
export type RunDto = {
  runId: string;
  targetName: string;
  templateName: string;
  startDate: string;
  endDate: string;
  workDays: number[];
  holidays: string[];
  percent: number;
  items: ItemDto[];
};
/** 되돌리기에 쓰는 «바뀌기 전 날짜». */
export type DateSnapshot = { unitId: string; startDate: string; dueDate: string }[];

const MAX_ITEMS = 1000;
const MAX_TITLE = 200;

/** 완료한 작업량 ÷ 전체 작업량. 작업량이 없으면 0. */
export function percentDone(items: { weight: number; done: boolean }[]): number {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return 0;
  return Math.round((items.filter((i) => i.done).reduce((s, i) => s + i.weight, 0) / total) * 100);
}

const csv = (s: string) => (s === "" ? [] : s.split(","));

function checkDate(value: string): number {
  try {
    return toDayNumber(value);
  } catch {
    throw new AppError("invalid_input", "date");
  }
}

function checkRange(startDate: string, dueDate: string) {
  if (checkDate(dueDate) < checkDate(startDate)) throw new AppError("invalid_input", "range");
}

function cleanTitle(title: string): string {
  const t = title.trim().replace(/\s+/g, " ");
  if (t.length === 0 || t.length > MAX_TITLE) throw new AppError("invalid_input", "title");
  return t;
}

export async function timeline(db: Db): Promise<RunDto[]> {
  const runs = await db.run.findMany({
    include: { target: true, template: true, items: { orderBy: { seq: "asc" } } },
    orderBy: [{ target: { name: "asc" } }, { createdAt: "asc" }],
  });
  return runs.map((r) => ({
    runId: r.id,
    targetName: r.target.name,
    templateName: r.template.name,
    startDate: r.startDate,
    endDate: r.endDate,
    workDays: parseWorkDays(r.workDays),
    holidays: csv(r.holidays),
    percent: percentDone(r.items),
    items: r.items.map((i) => ({ unitId: i.unitId, title: i.title, startDate: i.startDate, dueDate: i.dueDate, locked: i.locked, done: i.done })),
  }));
}

export async function getRun(db: Db, runId: string) {
  const r = await db.run.findUnique({
    where: { id: runId },
    include: { target: true, template: true, items: { orderBy: { seq: "asc" } }, links: { orderBy: { createdAt: "desc" } } },
  });
  if (!r) throw new AppError("not_found", "run");
  return r;
}

export async function toggleItem(db: Db, input: { runId: string; unitId: string; done: boolean }, now: Date = new Date()) {
  const res = await db.runItem.updateMany({
    where: { runId: input.runId, unitId: input.unitId },
    data: { done: input.done, doneAt: input.done ? now : null },
  });
  if (res.count !== 1) throw new AppError("not_found", "item");
}

export async function setNote(db: Db, input: { runId: string; note: string }) {
  if (input.note.length > 5000) throw new AppError("invalid_input", "note");
  const res = await db.run.updateMany({ where: { id: input.runId }, data: { internalNote: input.note } });
  if (res.count !== 1) throw new AppError("not_found", "run");
}

export async function deleteRun(db: Db, runId: string) {
  const res = await db.run.deleteMany({ where: { id: runId } });
  if (res.count !== 1) throw new AppError("not_found", "run");
}

type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

async function loadRun(tx: Tx, runId: string) {
  const run = await tx.run.findUnique({ where: { id: runId }, include: { items: { orderBy: { seq: "asc" } } } });
  if (!run) throw new AppError("not_found", "run");
  return run;
}

async function writeDates(tx: Tx, runId: string, before: { unitId: string; startDate: string; dueDate: string }[], after: DateSnapshot): Promise<DateSnapshot> {
  const previous: DateSnapshot = [];
  for (const a of after) {
    const old = before.find((b) => b.unitId === a.unitId);
    if (!old || (old.startDate === a.startDate && old.dueDate === a.dueDate)) continue;
    previous.push({ unitId: old.unitId, startDate: old.startDate, dueDate: old.dueDate });
    await tx.runItem.update({ where: { runId_unitId: { runId, unitId: a.unitId } }, data: { startDate: a.startDate, dueDate: a.dueDate } });
  }
  return previous;
}

/**
 * 끌어다 놓은 날짜까지의 근무일 칸 수. 쉬는 날에 놓으면, 앞으로 갈 때는 다음 근무일로,
 * 뒤로 갈 때는 «이전» 근무일로 본다(월요일 막대를 주말로 당기면 금요일이 된다).
 */
function workdayDelta(cal: CompiledCalendar, from: string, to: string): number {
  let target = to;
  if (checkDate(to) < checkDate(from) && !cal.isWorkday(to)) target = cal.addWorkdays(to, -1);
  return cal.workdaysBetween(from, target);
}

export type MoveResult = { moved: boolean; workdays: number; conflicts: ShiftConflict[]; overflow: string[]; previous: DateSnapshot };

const NOTHING: MoveResult = { moved: false, workdays: 0, conflicts: [], overflow: [], previous: [] };

/**
 * 막대를 옮긴다. mode "following"(기본)은 이 항목과 뒤를 함께 밀고(엔진 shiftPlan 의 규칙),
 * "single" 은 이 항목만 옮긴다.
 */
export async function moveItem(
  db: Db,
  input: { runId: string; unitId: string; newStartDate: string; mode?: "following" | "single" },
): Promise<MoveResult> {
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const target = run.items.find((i) => i.unitId === input.unitId);
    if (!target) throw new AppError("not_found", "item");
    if (target.done) throw new AppError("conflict", "item_done");
    if (target.locked) throw new AppError("conflict", "item_locked");

    const calendar = { workDays: parseWorkDays(run.workDays), holidays: csv(run.holidays) };
    const cal = compileCalendar(calendar);
    const workdays = workdayDelta(cal, target.startDate, input.newStartDate);
    if (workdays === 0) return NOTHING;

    const before: PlanItem[] = run.items.map((i) => ({
      unitId: i.unitId, title: i.title, weight: i.weight, startDate: i.startDate, dueDate: i.dueDate, locked: i.locked, done: i.done,
    }));
    let after: PlanItem[];
    let conflicts: ShiftConflict[] = [];
    let overflow: string[] = [];
    if (input.mode === "single") {
      const startDate = cal.addWorkdays(target.startDate, workdays);
      const dueDate = cal.addWorkdays(target.dueDate, workdays);
      after = before.map((b) => (b.unitId === target.unitId ? { ...b, startDate, dueDate } : b));
      overflow = !target.done && toDayNumber(dueDate) > toDayNumber(run.endDate) ? [target.unitId] : [];
    } else {
      // «이 항목과 뒤»만 민다. 앞 항목이 날짜가 겹친다고 딸려 늘어나지 않게, 계산에서는 앞의 비고정 항목을 못 움직이는 것으로 둔다.
      const bounded = before.map((b, i) => (i < run.items.indexOf(target) && !b.locked ? { ...b, done: true } : b));
      const result = shiftPlan(bounded, { from: target.startDate, workdays, calendar, planEnd: run.endDate });
      if (!result.ok) throw new AppError("conflict", result.reason);
      ({ items: after, conflicts, overflow } = result);
    }
    const previous = await writeDates(tx, run.id, before, after);
    return { moved: true, workdays, conflicts, overflow, previous };
  });
}

/**
 * 막대 오른쪽 끝을 끌어 마감일을 바꾼다. shiftFollowing 이면 순서상 뒤의 미완료·비고정 항목을 같은 근무일만큼 옮긴다.
 */
export async function resizeItem(
  db: Db,
  input: { runId: string; unitId: string; newDueDate: string; shiftFollowing?: boolean },
): Promise<MoveResult> {
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const target = run.items.find((i) => i.unitId === input.unitId);
    if (!target) throw new AppError("not_found", "item");
    if (target.done) throw new AppError("conflict", "item_done");
    if (target.locked) throw new AppError("conflict", "item_locked");
    const cal = compileCalendar({ workDays: parseWorkDays(run.workDays), holidays: csv(run.holidays) });
    let workdays = workdayDelta(cal, target.dueDate, input.newDueDate);
    if (workdays === 0) return NOTHING;
    let dueDate = cal.addWorkdays(target.dueDate, workdays);
    if (toDayNumber(dueDate) < toDayNumber(target.startDate)) {
      dueDate = target.startDate; // 시작일 앞으로는 줄이지 않는다
      workdays = cal.workdaysBetween(target.dueDate, dueDate);
      if (workdays === 0) return NOTHING;
    }
    const after: DateSnapshot = [{ unitId: target.unitId, startDate: target.startDate, dueDate }];
    if (input.shiftFollowing) {
      for (const i of run.items) {
        if (i.seq <= target.seq || i.done || i.locked) continue;
        after.push({ unitId: i.unitId, startDate: cal.addWorkdays(i.startDate, workdays), dueDate: cal.addWorkdays(i.dueDate, workdays) });
      }
    }
    const previous = await writeDates(tx, run.id, run.items, after);
    const overflow = after.filter((a) => toDayNumber(a.dueDate) > toDayNumber(run.endDate)).map((a) => a.unitId);
    // 밀린 결과가 고정 항목의 마감을 넘거나(앞 항목) 그보다 당겨지면(뒤 항목) 알린다. 자동으로 고치지 않는다.
    const conflicts: ShiftConflict[] = [];
    for (const locked of run.items) {
      if (!locked.locked || locked.done) continue;
      for (const a of after) {
        const moved = run.items.find((i) => i.unitId === a.unitId);
        if (!moved || moved.unitId === locked.unitId) continue;
        const crossed = moved.seq < locked.seq ? toDayNumber(a.dueDate) > toDayNumber(locked.dueDate) : toDayNumber(a.dueDate) < toDayNumber(locked.dueDate);
        if (crossed) conflicts.push({ lockedId: locked.unitId, itemId: moved.unitId });
      }
    }
    return { moved: true, workdays, conflicts, overflow, previous };
  });
}

/** 되돌리기: 옮기기 전 날짜를 그대로 다시 쓴다. */
export async function restoreDates(db: Db, input: { runId: string; items: DateSnapshot }) {
  if (input.items.length === 0 || input.items.length > MAX_ITEMS) throw new AppError("invalid_input", "items");
  input.items.forEach((i) => checkRange(i.startDate, i.dueDate));
  await db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    if (input.items.some((i) => !run.items.some((r) => r.unitId === i.unitId))) throw new AppError("not_found", "item");
    await writeDates(tx, run.id, run.items, input.items);
  });
}

/** 상세 편집: 제목·날짜·고정을 직접 고친다. 여기서는 완료·고정 항목도 고칠 수 있다(고정을 풀 수 있어야 한다). */
export async function updateItem(
  db: Db,
  input: { runId: string; unitId: string; title: string; startDate: string; dueDate: string; locked: boolean },
) {
  const title = cleanTitle(input.title);
  checkRange(input.startDate, input.dueDate);
  const res = await db.runItem.updateMany({
    where: { runId: input.runId, unitId: input.unitId },
    data: { title, startDate: input.startDate, dueDate: input.dueDate, locked: input.locked },
  });
  if (res.count !== 1) throw new AppError("not_found", "item");
}

/** 항목을 afterUnitId 뒤에(없으면 맨 끝에) 넣는다. */
export async function addItem(
  db: Db,
  input: { runId: string; afterUnitId?: string; title: string; startDate: string; dueDate: string },
): Promise<string> {
  const title = cleanTitle(input.title);
  checkRange(input.startDate, input.dueDate);
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    if (run.items.length >= MAX_ITEMS) throw new AppError("invalid_input", "too_many");
    let seq = run.items.length === 0 ? 0 : (run.items.at(-1) as { seq: number }).seq + 1;
    if (input.afterUnitId) {
      const after = run.items.find((i) => i.unitId === input.afterUnitId);
      if (!after) throw new AppError("not_found", "item");
      seq = after.seq + 1;
      await tx.runItem.updateMany({ where: { runId: run.id, seq: { gte: seq } }, data: { seq: { increment: 1 } } });
    }
    const unitId = `c${randomBytes(6).toString("hex")}`;
    await tx.runItem.create({ data: { runId: run.id, seq, unitId, title, weight: 1, startDate: input.startDate, dueDate: input.dueDate } });
    return unitId;
  });
}

export async function deleteItem(db: Db, input: { runId: string; unitId: string }) {
  const res = await db.runItem.deleteMany({ where: { runId: input.runId, unitId: input.unitId } });
  if (res.count !== 1) throw new AppError("not_found", "item");
}

/**
 * 일정의 시작·종료일, 휴일, 일하는 요일을 바꾼다. 완료·고정 항목의 날짜는 그대로 두고
 * 나머지를 작업량 비례로 다시 나눈다. 시작일을 바꾸지 않았다면 남은 첫 항목의 시작일부터 나눈다.
 */
export async function updateRun(
  db: Db,
  input: { runId: string; startDate: string; endDate: string; holidays: string[]; workDays: number[] },
): Promise<void> {
  checkRange(input.startDate, input.endDate);
  if (input.holidays.length > 500) throw new AppError("invalid_input", "holidays");
  input.holidays.forEach(checkDate);
  const workDays = parseWorkDays(input.workDays.join(","));
  await db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const data = { startDate: input.startDate, endDate: input.endDate, holidays: input.holidays.join(","), workDays: workDays.join(",") };
    const changed = data.startDate !== run.startDate || data.endDate !== run.endDate || data.holidays !== run.holidays || data.workDays !== run.workDays;
    if (!changed) return;
    await tx.run.update({ where: { id: run.id }, data });

    const open = run.items.filter((i) => !i.done && !i.locked);
    const first = open[0];
    if (!first) return;
    const startChanged = data.startDate !== run.startDate;
    const fits = compileCalendar({ workDays, holidays: input.holidays }).countWorkdays(first.startDate, data.endDate) >= 1;
    const from = !startChanged && fits ? first.startDate : data.startDate;
    let items: PlanItem[];
    try {
      items = planUnits(open.map((i) => ({ id: i.unitId, title: i.title, weight: i.weight })), {
        start: from,
        end: data.endDate,
        calendar: { workDays, holidays: input.holidays },
      }).items;
    } catch {
      throw new AppError("invalid_input", "range");
    }
    await writeDates(tx, run.id, run.items, items);
  });
}
