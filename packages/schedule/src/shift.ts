import { compileCalendar, type WorkCalendar } from "./calendar.ts";
import { compareDates, toDayNumber } from "./date.ts";
import type { PlanItem } from "./plan.ts";

export type ShiftOptions = {
  /** 이 날짜 이후에 걸린 항목부터 민다. */
  from: string;
  /** 근무일 기준 이동량. 음수면 당긴다. */
  workdays: number;
  calendar: WorkCalendar;
  /** 이 날짜보다 앞으로 당기지 못하게 하는 하한(보통 오늘). */
  notBefore?: string;
  /** 계획 끝. 넘기는 항목은 늘려 주지 않고 overflow 로 알린다. */
  planEnd?: string;
};

export type ShiftConflict = {
  /** 손으로 고정한 항목. */
  lockedId: string;
  /** 밀린 결과 고정 항목의 마감보다 늦어진, 순서상 앞선 항목. */
  itemId: string;
};

export type ShiftResult =
  | { ok: true; items: PlanItem[]; conflicts: ShiftConflict[]; overflow: string[] }
  | { ok: false; reason: "before_limit" };

/**
 * 일정 밀기. 규칙:
 *  1. 완료 항목과 고정(locked) 항목은 움직이지 않는다.
 *  2. 마감이 from 이상인 미완료 항목의 마감을 workdays 만큼 옮긴다.
 *  3. 시작일은 from 이상일 때만 옮긴다(이미 시작한 항목은 마감만 늘어난다).
 *  4. 계획 끝을 넘겨도 끝을 늘리지 않는다 — overflow 로 알릴 뿐이다.
 *  5. 밀거나 당겨서 고정 항목과 순서가 뒤집히면 conflicts 로 알린다(자동 해결하지 않는다).
 */
export function shiftPlan(items: readonly PlanItem[], options: ShiftOptions): ShiftResult {
  const cal = compileCalendar(options.calendar);
  const fromDay = toDayNumber(options.from);
  const notBeforeDay = options.notBefore === undefined ? null : toDayNumber(options.notBefore);
  const move = (date: string) => (options.workdays === 0 ? date : cal.addWorkdays(date, options.workdays));

  const moved = new Set<string>();
  const result: PlanItem[] = [];
  for (const item of items) {
    const movable = !item.done && !item.locked && toDayNumber(item.dueDate) >= fromDay;
    if (!movable) {
      result.push({ ...item });
      continue;
    }
    const startMoves = toDayNumber(item.startDate) >= fromDay;
    const startDate = startMoves ? move(item.startDate) : item.startDate;
    const movedDue = move(item.dueDate);
    // 하한은 «실제로 옮긴 날짜»에만 적용한다. 이미 시작한 항목의 옛 시작일은 당기기와 무관하다.
    if (notBeforeDay !== null && options.workdays < 0 && ((startMoves && toDayNumber(startDate) < notBeforeDay) || toDayNumber(movedDue) < notBeforeDay)) {
      return { ok: false, reason: "before_limit" };
    }
    const dueDate = compareDates(movedDue, startDate) < 0 ? startDate : movedDue; // 이미 시작한 항목이 시작일 앞으로 당겨지진 않는다
    moved.add(item.unitId);
    result.push({ ...item, startDate, dueDate });
  }

  const conflicts: ShiftConflict[] = [];
  result.forEach((locked, j) => {
    if (!locked.locked || locked.done) return;
    for (let i = 0; i < result.length; i += 1) {
      if (i === j) continue;
      const other = result[i] as PlanItem;
      if (!moved.has(other.unitId)) continue;
      // 순서가 뒤집히면 충돌: 앞선 항목이 고정 마감을 넘었거나, 뒤 항목이 고정 마감 앞으로 당겨졌다.
      const crossed = i < j ? compareDates(other.dueDate, locked.dueDate) > 0 : compareDates(other.dueDate, locked.dueDate) < 0;
      if (crossed) conflicts.push({ lockedId: locked.unitId, itemId: other.unitId });
    }
  });

  const overflow =
    options.planEnd === undefined
      ? []
      : result.filter((it) => !it.done && compareDates(it.dueDate, options.planEnd as string) > 0).map((it) => it.unitId);

  return { ok: true, items: result, conflicts, overflow };
}
