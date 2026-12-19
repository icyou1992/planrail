import { compileCalendar, shiftPlan, type PlanItem, type ShiftConflict } from "@planrail/schedule";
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

/** 완료한 작업량 ÷ 전체 작업량. 작업량이 없으면 0. */
export function percentDone(items: { weight: number; done: boolean }[]): number {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return 0;
  return Math.round((items.filter((i) => i.done).reduce((s, i) => s + i.weight, 0) / total) * 100);
}

const csv = (s: string) => (s === "" ? [] : s.split(","));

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

export type MoveResult = { moved: boolean; workdays: number; conflicts: ShiftConflict[]; overflow: string[] };

/**
 * 막대를 끌어다 놓은 날짜(newStartDate)를 근무일 이동량으로 바꿔 «이 항목과 그 뒤»를 민다.
 * 규칙(완료·고정 불이동, 충돌·넘침은 알리기만)은 전부 엔진 shiftPlan 이 정한다. 여기서는 다시 구현하지 않는다.
 */
export async function moveItem(db: Db, input: { runId: string; unitId: string; newStartDate: string }): Promise<MoveResult> {
  return db.$transaction(async (tx) => {
    const run = await tx.run.findUnique({ where: { id: input.runId }, include: { items: { orderBy: { seq: "asc" } } } });
    if (!run) throw new AppError("not_found", "run");
    const target = run.items.find((i) => i.unitId === input.unitId);
    if (!target) throw new AppError("not_found", "item");
    if (target.done) throw new AppError("conflict", "item_done");
    if (target.locked) throw new AppError("conflict", "item_locked");

    const calendar = { workDays: parseWorkDays(run.workDays), holidays: csv(run.holidays) };
    let workdays: number;
    try {
      workdays = compileCalendar(calendar).workdaysBetween(target.startDate, input.newStartDate);
    } catch {
      throw new AppError("invalid_input", "date");
    }
    if (workdays === 0) return { moved: false, workdays: 0, conflicts: [], overflow: [] };

    const before: PlanItem[] = run.items.map((i) => ({
      unitId: i.unitId, title: i.title, weight: i.weight, startDate: i.startDate, dueDate: i.dueDate, locked: i.locked, done: i.done,
    }));
    const result = shiftPlan(before, { from: target.startDate, workdays, calendar, planEnd: run.endDate });
    if (!result.ok) throw new AppError("conflict", result.reason);

    for (const after of result.items) {
      const old = before.find((b) => b.unitId === after.unitId);
      if (old && (old.startDate !== after.startDate || old.dueDate !== after.dueDate)) {
        await tx.runItem.update({
          where: { runId_unitId: { runId: run.id, unitId: after.unitId } },
          data: { startDate: after.startDate, dueDate: after.dueDate },
        });
      }
    }
    return { moved: true, workdays, conflicts: result.conflicts, overflow: result.overflow };
  });
}
