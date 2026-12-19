import { compileCalendar, type WorkCalendar } from "./calendar.ts";
import { toDayNumber } from "./date.ts";
import { PlanError } from "./errors.ts";
import type { Unit } from "./split.ts";

export type PlanItem = {
  unitId: string;
  title: string;
  weight: number;
  startDate: string;
  dueDate: string;
  /** 사용자가 마감을 손으로 고정했다. 일정 밀기에서 움직이지 않는다. */
  locked: boolean;
  done: boolean;
};

export type PlanOptions = {
  start: string;
  calendar: WorkCalendar;
  /** 끝 날짜를 정하면 그 안의 근무일에 작업량 비례로 나눈다. */
  end?: string;
  /** 하루에 소화할 작업량을 정하면 끝 날짜가 결과로 나온다. end 와 둘 중 정확히 하나. */
  weightPerWorkday?: number;
  /** 단위 id → 고정 마감일. */
  pins?: Readonly<Record<string, string>>;
};

export type PlanResult = {
  items: PlanItem[];
  /** 배분에 쓴 근무일 수. */
  workdays: number;
  /** 마지막 항목의 마감일. 항목이 없으면 null. */
  endDate: string | null;
};

/**
 * 단위들에 시작·마감일을 배분한다. 누적 작업량 비율로 근무일 칸을 자르므로
 * 단위가 근무일보다 많으면 여러 단위가 같은 날을 나눠 쓰고, 적으면 한 단위가 며칠을 쓴다.
 * 고정 마감(pins)은 해당 항목만 덮어쓰고 다른 항목은 다시 나누지 않는다.
 * 고정일이 주말·휴일이어도 거부하지 않는다 — 토요일 시험일처럼 일부러 정하는 날일 수 있다.
 */
export function planUnits(units: readonly Unit[], options: PlanOptions): PlanResult {
  const cal = compileCalendar(options.calendar);
  const hasEnd = options.end !== undefined;
  const hasPace = options.weightPerWorkday !== undefined;
  if (hasEnd === hasPace) throw new PlanError("invalid_option", "give exactly one of end / weightPerWorkday");

  const seen = new Set<string>();
  for (const u of units) {
    if (!Number.isFinite(u.weight) || u.weight <= 0) throw new PlanError("invalid_option", `weight must be a finite number > 0: ${u.id}`);
    if (seen.has(u.id)) throw new PlanError("duplicate_unit", `two units share the id ${u.id}`);
    seen.add(u.id);
  }
  for (const id of Object.keys(options.pins ?? {})) {
    if (!units.some((u) => u.id === id)) throw new PlanError("unknown_unit", `pin for unknown unit: ${id}`);
  }
  if (units.length === 0) return { items: [], workdays: 0, endDate: null };

  const first = cal.rollForward(options.start);
  const total = units.reduce((s, u) => s + u.weight, 0);
  if (!(total > 0)) throw new PlanError("invalid_option", "total weight must be > 0");

  let slots: number;
  if (hasEnd) {
    slots = cal.countWorkdays(first, options.end as string);
    if (slots < 1) throw new PlanError("invalid_option", "end has no working day on or after start");
  } else {
    const pace = options.weightPerWorkday as number;
    if (!Number.isFinite(pace) || pace <= 0) throw new PlanError("invalid_option", `weightPerWorkday must be > 0: ${pace}`);
    slots = Math.max(1, Math.ceil(total / pace - 1e-9));
  }

  const items: PlanItem[] = [];
  let cumulative = 0;
  let prevEnd = 0;
  for (const unit of units) {
    cumulative += unit.weight;
    const endIdx = Math.min(slots, Math.max(prevEnd, 1, Math.ceil((cumulative / total) * slots - 1e-9)));
    const startIdx = prevEnd === 0 ? 1 : endIdx > prevEnd ? prevEnd + 1 : prevEnd;
    prevEnd = endIdx;

    let startDate = cal.nthWorkday(first, startIdx);
    let dueDate = cal.nthWorkday(first, endIdx);
    const pin = options.pins?.[unit.id];
    if (pin !== undefined) {
      toDayNumber(pin);
      dueDate = pin;
      if (toDayNumber(pin) < toDayNumber(startDate)) startDate = pin;
    }
    items.push({ unitId: unit.id, title: unit.title, weight: unit.weight, startDate, dueDate, locked: pin !== undefined, done: false });
  }

  const endDate = items.reduce((max, it) => (toDayNumber(it.dueDate) > toDayNumber(max) ? it.dueDate : max), (items[0] as PlanItem).dueDate);
  return { items, workdays: slots, endDate };
}
