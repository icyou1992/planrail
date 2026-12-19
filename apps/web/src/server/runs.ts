import { randomBytes } from "node:crypto";
import { cascade, compileCalendar, createsCycle, MAX_LAG, MIN_LAG, planUnits, toDayNumber, violated, type CompiledCalendar, type Link, type PlanItem, type Violation } from "@planrail/schedule";
import { descendants, percentOf, type ItemDto, type Kind, type LinkDto } from "../lib/tree";
import type { Db } from "./db";
import { AppError } from "./errors";
import { parseWorkDays } from "./templates";

export type { ItemDto, LinkDto } from "../lib/tree";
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
  links: LinkDto[];
};
/** 되돌리기에 쓰는 «바뀌기 전 날짜». */
export type DateSnapshot = { unitId: string; startDate: string; dueDate: string }[];

const MAX_ITEMS = 1000;
const MAX_TITLE = 200;
const MAX_DEPTH = 3;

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

type Row = {
  unitId: string; parentUnitId: string | null; kind: string; title: string; startDate: string; dueDate: string;
  weight: number; progress: number; done: boolean; locked: boolean; baselineStart: string; baselineDue: string; seq: number;
};

export const toItemDto = (i: Row): ItemDto => ({
  unitId: i.unitId, parentId: i.parentUnitId, kind: i.kind as Kind, title: i.title, startDate: i.startDate, dueDate: i.dueDate,
  weight: i.weight, progress: i.progress, done: i.done, locked: i.locked, baselineStart: i.baselineStart, baselineDue: i.baselineDue,
});
const toLink = (d: { fromUnitId: string; toUnitId: string; lag: number }): LinkDto => ({ from: d.fromUnitId, to: d.toUnitId, lag: d.lag });

export async function timeline(db: Db): Promise<RunDto[]> {
  const runs = await db.run.findMany({
    include: { target: true, template: true, items: { orderBy: { seq: "asc" } }, dependencies: true },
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
    percent: percentOf(r.items),
    items: r.items.map(toItemDto),
    links: r.dependencies.map(toLink),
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
    where: { runId: input.runId, unitId: input.unitId, kind: { not: "phase" } },
    data: { done: input.done, doneAt: input.done ? now : null, progress: input.done ? 100 : 0 },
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
  const run = await tx.run.findUnique({ where: { id: runId }, include: { items: { orderBy: { seq: "asc" } }, dependencies: true } });
  if (!run) throw new AppError("not_found", "run");
  return run;
}
type LoadedRun = Awaited<ReturnType<typeof loadRun>>;

const calendarOf = (run: { workDays: string; holidays: string }) => ({ workDays: parseWorkDays(run.workDays), holidays: csv(run.holidays) });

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
  const days = cal.workdaysBetween(from, target);
  // 쉬는 날에 시작하는 막대를 다음 근무일로 옮기는 것은 0칸이 아니라 1칸이다.
  return days === 0 && checkDate(target) > checkDate(from) && !cal.isWorkday(from) ? 1 : days;
}

export type MoveResult = { moved: boolean; conflicts: Violation[]; overflow: string[]; previous: DateSnapshot };

const NOTHING: MoveResult = { moved: false, conflicts: [], overflow: [], previous: [] };

/**
 * 직접 바꾼 날짜(direct)를 적용하고, 연결을 따라 후속을 뒤로 민 뒤 저장한다.
 * 직접 바꾼 항목은 놓은 자리에 둔다 — 앞 작업보다 당겼으면 conflicts 로 알린다.
 */
async function settle(tx: Tx, run: LoadedRun, direct: DateSnapshot, extraSeeds: string[] = [], keepDirect = true): Promise<MoveResult> {
  const links: Link[] = run.dependencies.map(toLink);
  const changed = new Set(direct.map((d) => d.unitId));
  const items = run.items
    .filter((i) => i.kind !== "phase")
    .map((i) => {
      const d = direct.find((x) => x.unitId === i.unitId);
      return { id: i.unitId, startDate: d?.startDate ?? i.startDate, dueDate: d?.dueDate ?? i.dueDate, fixed: i.done || i.locked || (keepDirect && changed.has(i.unitId)), milestone: i.kind === "milestone" };
    });
  // keepDirect=false(일정 재분배)면 새로 나눈 날짜도 연결을 지키도록 함께 밀린다.
  const seeds = [...links.filter((l) => changed.has(l.from)).map((l) => l.to), ...(keepDirect ? [] : changed), ...extraSeeds];
  const calendar = calendarOf(run);
  const result = cascade(items, links, calendar, seeds);
  const after = result.items.map((i) => ({ unitId: i.id, startDate: i.startDate, dueDate: i.dueDate }));
  const previous = await writeDates(tx, run.id, run.items, after);
  if (previous.length === 0) return NOTHING;
  const touched = new Set(previous.map((p) => p.unitId));
  const conflicts = violated(result.items, links, calendar).filter((v) => touched.has(v.from) || touched.has(v.to));
  const overflow = after.filter((a) => touched.has(a.unitId) && toDayNumber(a.dueDate) > toDayNumber(run.endDate)).map((a) => a.unitId);
  return { moved: true, conflicts, overflow, previous };
}

function findItem(run: LoadedRun, unitId: string) {
  const item = run.items.find((i) => i.unitId === unitId);
  if (!item) throw new AppError("not_found", "item");
  return item;
}

function assertOpen(item: { done: boolean; locked: boolean }) {
  if (item.done) throw new AppError("conflict", "item_done");
  if (item.locked) throw new AppError("conflict", "item_locked");
}

/**
 * 막대를 옮긴다. 작업·마일스톤은 그것만 옮기고 후속을 민다.
 * 단계(unitId) 나 프로젝트 전체(unitId 생략)는 그 아래 미완료·비고정 항목을 함께 옮긴다.
 */
export async function moveItem(db: Db, input: { runId: string; unitId?: string; newStartDate: string }): Promise<MoveResult> {
  checkDate(input.newStartDate);
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const cal = compileCalendar(calendarOf(run));
    const target = input.unitId ? findItem(run, input.unitId) : null;
    const tree = run.items.map((i) => ({ unitId: i.unitId, parentId: i.parentUnitId }));
    const scope = target && target.kind !== "phase" ? [target] : run.items.filter((i) => i.kind !== "phase" && (!target || descendants(tree, target.unitId).includes(i.unitId)));
    if (target && target.kind !== "phase") assertOpen(target);
    if (scope.length === 0) return NOTHING;
    const from = scope.reduce((min, i) => (toDayNumber(i.startDate) < toDayNumber(min) ? i.startDate : min), scope[0]!.startDate);
    const workdays = workdayDelta(cal, from, input.newStartDate);
    if (workdays === 0) return NOTHING;
    const direct = scope
      .filter((i) => !i.done && !i.locked)
      .map((i) => {
        const startDate = cal.addWorkdays(i.startDate, workdays);
        return { unitId: i.unitId, startDate, dueDate: i.kind === "milestone" ? startDate : cal.addWorkdays(i.dueDate, workdays) };
      });
    if (direct.length === 0) throw new AppError("conflict", "item_locked");
    return settle(tx, run, direct);
  });
}

/** 막대 오른쪽 끝을 끌어 마감일을 바꾼다. 시작일 앞으로는 줄이지 않는다. */
export async function resizeItem(db: Db, input: { runId: string; unitId: string; newDueDate: string }): Promise<MoveResult> {
  checkDate(input.newDueDate);
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const target = findItem(run, input.unitId);
    if (target.kind !== "task") throw new AppError("invalid_input", "kind");
    assertOpen(target);
    const cal = compileCalendar(calendarOf(run));
    const workdays = workdayDelta(cal, target.dueDate, input.newDueDate);
    if (workdays === 0) return NOTHING;
    let dueDate = cal.addWorkdays(target.dueDate, workdays);
    if (toDayNumber(dueDate) < toDayNumber(target.startDate)) dueDate = target.startDate;
    return settle(tx, run, [{ unitId: target.unitId, startDate: target.startDate, dueDate }]);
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

/** 상세 편집. 완료·고정 항목도 여기서는 고칠 수 있다(고정을 풀 수 있어야 한다). 단계는 제목만 바뀐다. */
export async function updateItem(
  db: Db,
  input: { runId: string; unitId: string; title: string; startDate: string; dueDate: string; locked: boolean; progress: number },
  now: Date = new Date(),
): Promise<MoveResult> {
  const title = cleanTitle(input.title);
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const item = findItem(run, input.unitId);
    const where = { runId_unitId: { runId: run.id, unitId: item.unitId } };
    if (item.kind === "phase") {
      await tx.runItem.update({ where, data: { title } });
      return NOTHING;
    }
    const dueDate = item.kind === "milestone" ? input.startDate : input.dueDate;
    checkRange(input.startDate, dueDate);
    if (!Number.isInteger(input.progress) || input.progress < 0 || input.progress > 100) throw new AppError("invalid_input", "progress");
    const done = input.progress === 100;
    await tx.runItem.update({ where, data: { title, locked: input.locked, progress: input.progress, done, doneAt: done ? (item.doneAt ?? now) : null } });
    if (input.startDate === item.startDate && dueDate === item.dueDate) return NOTHING;
    return settle(tx, run, [{ unitId: item.unitId, startDate: input.startDate, dueDate }]);
  });
}

/**
 * 작업·마일스톤·단계를 넣는다. afterUnitId 가 있으면 그 항목(과 그 아래) 뒤, 같은 부모에.
 * 없으면 parentId(단계) 의 맨 끝, 그것도 없으면 프로젝트 맨 끝.
 */
export async function addItem(
  db: Db,
  input: { runId: string; kind?: Kind; parentId?: string; afterUnitId?: string; title: string; startDate: string; dueDate: string },
): Promise<string> {
  const title = cleanTitle(input.title);
  const kind = input.kind ?? "task";
  if (kind !== "task" && kind !== "phase" && kind !== "milestone") throw new AppError("invalid_input", "kind");
  const dueDate = kind === "milestone" ? input.startDate : input.dueDate;
  checkRange(input.startDate, dueDate);
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    if (run.items.length >= MAX_ITEMS) throw new AppError("invalid_input", "too_many");
    const tree = run.items.map((i) => ({ unitId: i.unitId, parentId: i.parentUnitId }));
    const after = input.afterUnitId ? findItem(run, input.afterUnitId) : null;
    const parent = after ? (after.parentUnitId ? findItem(run, after.parentUnitId) : null) : input.parentId ? findItem(run, input.parentId) : null;
    if (parent && parent.kind !== "phase") throw new AppError("invalid_input", "parent");
    let depth = 1;
    for (let p = parent; p; p = p.parentUnitId ? findItem(run, p.parentUnitId) : null) depth += 1;
    if (depth > MAX_DEPTH || (kind === "phase" && depth >= MAX_DEPTH)) throw new AppError("invalid_input", "depth");
    const anchor = after ?? parent;
    let seq = run.items.length === 0 ? 0 : (run.items.at(-1) as { seq: number }).seq + 1;
    if (anchor) {
      const block = new Set([anchor.unitId, ...descendants(tree, anchor.unitId)]);
      seq = Math.max(...run.items.filter((i) => block.has(i.unitId)).map((i) => i.seq)) + 1;
      await tx.runItem.updateMany({ where: { runId: run.id, seq: { gte: seq } }, data: { seq: { increment: 1 } } });
    }
    const unitId = `c${randomBytes(6).toString("hex")}`;
    await tx.runItem.create({
      data: { runId: run.id, seq, unitId, title, kind, parentUnitId: parent?.unitId ?? null, weight: 1, startDate: input.startDate, dueDate, baselineStart: input.startDate, baselineDue: dueDate },
    });
    return unitId;
  });
}

/** 항목과 그 아래를 지우고, 걸려 있던 연결도 지운다. 윗단계는 비어도 남긴다. */
export async function deleteItem(db: Db, input: { runId: string; unitId: string }) {
  await db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    findItem(run, input.unitId);
    const gone = [input.unitId, ...descendants(run.items.map((i) => ({ unitId: i.unitId, parentId: i.parentUnitId })), input.unitId)];
    await tx.dependency.deleteMany({ where: { runId: run.id, OR: [{ fromUnitId: { in: gone } }, { toUnitId: { in: gone } }] } });
    await tx.runItem.deleteMany({ where: { runId: run.id, unitId: { in: gone } } });
  });
}

/** 연결을 만들거나 lag 를 바꾸고, 필요하면 후속을 민다. */
export async function linkItems(db: Db, input: { runId: string; from: string; to: string; lag?: number }): Promise<MoveResult> {
  const lag = input.lag ?? 0;
  if (!Number.isInteger(lag) || lag < MIN_LAG || lag > MAX_LAG) throw new AppError("invalid_input", "lag");
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    if (findItem(run, input.from).kind === "phase" || findItem(run, input.to).kind === "phase") throw new AppError("invalid_input", "kind");
    const others = run.dependencies.filter((d) => !(d.fromUnitId === input.from && d.toUnitId === input.to)).map(toLink);
    if (createsCycle(others, input.from, input.to)) throw new AppError("conflict", "cycle");
    await tx.dependency.upsert({
      where: { runId_fromUnitId_toUnitId: { runId: run.id, fromUnitId: input.from, toUnitId: input.to } },
      create: { runId: run.id, fromUnitId: input.from, toUnitId: input.to, lag },
      update: { lag },
    });
    const fresh = await loadRun(tx, run.id);
    const result = await settle(tx, fresh, [], [input.to]);
    const calendar = calendarOf(fresh);
    const after = await loadRun(tx, run.id);
    const conflicts = violated(after.items.map((i) => ({ id: i.unitId, startDate: i.startDate, dueDate: i.dueDate })), [{ from: input.from, to: input.to, lag }], calendar);
    return { ...result, conflicts: [...result.conflicts, ...conflicts.filter((c) => !result.conflicts.some((r) => r.from === c.from && r.to === c.to))] };
  });
}

export async function unlinkItems(db: Db, input: { runId: string; from: string; to: string }) {
  const res = await db.dependency.deleteMany({ where: { runId: input.runId, fromUnitId: input.from, toUnitId: input.to } });
  if (res.count !== 1) throw new AppError("not_found", "link");
}

/** 지금 날짜를 기준선으로 다시 잡는다. */
export async function rebaseline(db: Db, runId: string) {
  await db.$transaction(async (tx) => {
    const run = await loadRun(tx, runId);
    for (const i of run.items) await tx.runItem.update({ where: { id: i.id }, data: { baselineStart: i.startDate, baselineDue: i.dueDate } });
  });
}

/**
 * 일정의 시작·종료일, 휴일, 일하는 요일을 바꾼다. 완료·고정 항목의 날짜는 그대로 두고
 * 남은 작업을 작업량 비례로 다시 나눈다. 시작일을 바꾸지 않았다면 남은 첫 작업의 시작일부터 나눈다.
 * 마일스톤은 시작일이 옮겨진 만큼 함께 옮긴다. 나눈 뒤에도 연결(간격 포함)은 지키며, 못 지킨 것은 돌려준다.
 */
export async function updateRun(
  db: Db,
  input: { runId: string; startDate: string; endDate: string; holidays: string[]; workDays: number[] },
): Promise<{ conflicts: Violation[]; overflow: string[] }> {
  checkRange(input.startDate, input.endDate);
  if (input.holidays.length > 500) throw new AppError("invalid_input", "holidays");
  input.holidays.forEach(checkDate);
  const workDays = parseWorkDays(input.workDays.join(","));
  return db.$transaction(async (tx) => {
    const run = await loadRun(tx, input.runId);
    const data = { startDate: input.startDate, endDate: input.endDate, holidays: input.holidays.join(","), workDays: workDays.join(",") };
    const changed = data.startDate !== run.startDate || data.endDate !== run.endDate || data.holidays !== run.holidays || data.workDays !== run.workDays;
    if (!changed) return { conflicts: [], overflow: [] };
    await tx.run.update({ where: { id: run.id }, data });

    const calendar = { workDays, holidays: input.holidays };
    const cal = compileCalendar(calendar);
    const startShift = data.startDate === run.startDate ? 0 : cal.workdaysBetween(run.startDate, data.startDate);
    const open = run.items.filter((i) => i.kind === "task" && !i.done && !i.locked);
    const moved: DateSnapshot = run.items
      .filter((i) => i.kind === "milestone" && !i.done && !i.locked && startShift !== 0)
      .map((i) => {
        const date = cal.addWorkdays(i.startDate, startShift);
        return { unitId: i.unitId, startDate: date, dueDate: date };
      });
    const first = open[0];
    if (first) {
      const startChanged = data.startDate !== run.startDate;
      const fits = cal.countWorkdays(first.startDate, data.endDate) >= 1;
      const from = !startChanged && fits ? first.startDate : data.startDate;
      let items: PlanItem[];
      try {
        items = planUnits(open.map((i) => ({ id: i.unitId, title: i.title, weight: i.weight })), { start: from, end: data.endDate, calendar }).items;
      } catch {
        throw new AppError("invalid_input", "range");
      }
      moved.push(...items.map((i) => ({ unitId: i.unitId, startDate: i.startDate, dueDate: i.dueDate })));
      // 작업이 근무일보다 많아지면 같은 날을 나눠 쓴다. 그런 연결은 «같은 날 허용»으로 바꾼다.
      for (const d of run.dependencies) {
        const a = items.find((i) => i.unitId === d.fromUnitId);
        const b = items.find((i) => i.unitId === d.toUnitId);
        if (a && b && d.lag === 0 && a.dueDate === b.startDate) {
          d.lag = -1;
          await tx.dependency.update({ where: { id: d.id }, data: { lag: -1 } });
        }
      }
    }
    if (moved.length > 0) await settle(tx, { ...run, ...data }, moved, [], false);
    const now = (await loadRun(tx, run.id)).items.filter((i) => i.kind !== "phase").map((i) => ({ id: i.unitId, startDate: i.startDate, dueDate: i.dueDate, done: i.done }));
    return {
      conflicts: violated(now, run.dependencies.map(toLink), calendar),
      overflow: now.filter((i) => !i.done && toDayNumber(i.dueDate) > toDayNumber(data.endDate)).map((i) => i.id),
    };
  });
}
