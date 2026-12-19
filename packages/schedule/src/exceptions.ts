import { PlanError } from "./errors.ts";
import { toDayNumber } from "./date.ts";
import type { Unit } from "./split.ts";

export type UnitException =
  | { type: "skip"; unitId: string }
  /** 같은 단위를 times 번 더 한다(기본 1). 원본 바로 뒤에 사본이 붙는다. */
  | { type: "repeat"; unitId: string; times?: number }
  | { type: "setDue"; unitId: string; date: string };

export type ExceptionResult = {
  units: Unit[];
  /** planUnits 의 pins 로 넘긴다. */
  pins: Record<string, string>;
};

/** 대상 한 곳에만 적용되는 예외를 단위 목록에 반영한다. 충돌하는 예외는 오류로 거부한다. */
export function applyExceptions(units: readonly Unit[], exceptions: readonly UnitException[]): ExceptionResult {
  const byId = new Map<string, Unit>();
  for (const u of units) {
    if (byId.has(u.id)) throw new PlanError("duplicate_unit", `two units share the id ${u.id}`);
    byId.set(u.id, u);
  }
  const skipped = new Set<string>();
  const repeats = new Map<string, number>();
  const pins: Record<string, string> = {};

  for (const ex of exceptions) {
    if (!byId.has(ex.unitId)) throw new PlanError("unknown_unit", `exception for unknown unit: ${ex.unitId}`);
    if (ex.type === "skip") {
      skipped.add(ex.unitId);
    } else if (ex.type === "repeat") {
      const times = ex.times ?? 1;
      if (!Number.isInteger(times) || times < 1) throw new PlanError("invalid_option", `repeat times must be >= 1: ${times}`);
      if (repeats.has(ex.unitId)) throw new PlanError("conflicting_exceptions", `two repeats for ${ex.unitId}`);
      repeats.set(ex.unitId, times);
    } else {
      toDayNumber(ex.date);
      if (ex.unitId in pins) throw new PlanError("conflicting_exceptions", `two setDue for ${ex.unitId}`);
      pins[ex.unitId] = ex.date;
    }
  }
  for (const id of skipped) {
    if (repeats.has(id) || id in pins) throw new PlanError("conflicting_exceptions", `${id} is skipped and also repeated or pinned`);
  }
  // 고정 마감은 어느 회차에 걸리는지 정할 수 없으므로 반복과 함께 쓰지 못하게 한다.
  for (const id of repeats.keys()) {
    if (id in pins) throw new PlanError("conflicting_exceptions", `${id} is repeated and pinned: which round would the date belong to?`);
  }

  const out: Unit[] = [];
  for (const unit of units) {
    if (skipped.has(unit.id)) continue;
    out.push(unit);
    const times = repeats.get(unit.id) ?? 0;
    let round = 1;
    for (let k = 1; k <= times; k += 1) {
      // 이미 사본이 있는 단위에 예외를 다시 적용해도 id 가 겹치지 않도록 빈 번호를 찾는다.
      do round += 1; while (byId.has(`${unit.id}~r${round}`));
      out.push({ ...unit, id: `${unit.id}~r${round}`, round });
    }
  }
  return { units: out, pins };
}
