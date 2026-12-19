import { fromDayNumber, toDayNumber, weekdayOf } from "./date.ts";
import { PlanError } from "./errors.ts";

export type WorkCalendar = {
  /** 근무 요일. 0=일 … 6=토. */
  workDays: readonly number[];
  /** 근무 요일이어도 쉬는 날. */
  holidays?: readonly string[];
};

export const MON_FRI: readonly number[] = [1, 2, 3, 4, 5];

// 근무일이 하나도 없는 달력으로 무한히 찾는 일을 막는 상한(약 50년).
const MAX_SCAN_DAYS = 366 * 50;

export type CompiledCalendar = {
  isWorkday(date: string): boolean;
  /** 그 날이 근무일이면 그대로, 아니면 다음 근무일. */
  rollForward(date: string): string;
  /**
   * n>0: 앞으로 n번째 근무일, n<0: 뒤로, n=0: rollForward. 시작일 자신은 세지 않는다.
   * 시작일이 쉬는 날이면 n=0 과 n=1 이 같은 «다음 근무일»이 된다(쉬는 날은 세지 않으므로).
   */
  addWorkdays(date: string, n: number): string;
  /** start 를 롤포워드한 날을 1번째로 세어 k번째(k>=1) 근무일. */
  nthWorkday(start: string, k: number): string;
  /** from~to 양끝 포함 근무일 수. to<from 이면 0. */
  countWorkdays(from: string, to: string): number;
  /**
   * from 에서 to 까지 근무일로 몇 칸 떨어졌는지(부호 있음). 끌어서 옮긴 날짜를 일정 밀기 양으로 바꿀 때 쓴다.
   * 쉬는 날은 가장 가까운 다음 근무일로 보고 센다. 같은 근무일이면 0.
   */
  workdaysBetween(from: string, to: string): number;
};

export function compileCalendar(cal: WorkCalendar): CompiledCalendar {
  if (cal.workDays.length === 0) throw new PlanError("invalid_calendar", "workDays is empty");
  const days = new Set<number>();
  for (const d of cal.workDays) {
    if (!Number.isInteger(d) || d < 0 || d > 6) throw new PlanError("invalid_calendar", `bad weekday: ${d}`);
    days.add(d);
  }
  const holidays = new Set<number>((cal.holidays ?? []).map(toDayNumber));

  const workdayN = (n: number): boolean => days.has(weekdayOf(n)) && !holidays.has(n);

  const rollN = (n: number): number => {
    for (let i = 0; i < MAX_SCAN_DAYS; i += 1) {
      if (workdayN(n)) return n;
      n += 1;
    }
    throw new PlanError("invalid_calendar", "no working day found within 50 years");
  };

  const addN = (n: number, count: number): number => {
    if (!Number.isInteger(count)) throw new PlanError("invalid_option", `workday count must be an integer: ${count}`);
    if (count === 0) return rollN(n);
    const step = count > 0 ? 1 : -1;
    let left = Math.abs(count);
    let scanned = 0;
    while (left > 0) {
      n += step;
      scanned += 1;
      if (scanned > MAX_SCAN_DAYS) throw new PlanError("invalid_calendar", "no working day found within 50 years");
      if (workdayN(n)) left -= 1;
    }
    return n;
  };

  const between = (a: number, b: number): number => {
    const ra = rollN(a);
    const rb = rollN(b);
    if (ra === rb) return 0;
    const [lo, hi, sign] = ra < rb ? [ra, rb, 1] : [rb, ra, -1];
    let count = 0;
    for (let n = lo + 1; n <= hi; n += 1) if (workdayN(n)) count += 1;
    return sign * count;
  };

  return {
    workdaysBetween: (from, to) => between(toDayNumber(from), toDayNumber(to)),
    isWorkday: (date) => workdayN(toDayNumber(date)),
    rollForward: (date) => fromDayNumber(rollN(toDayNumber(date))),
    addWorkdays: (date, n) => fromDayNumber(addN(toDayNumber(date), n)),
    nthWorkday: (start, k) => {
      if (!Number.isInteger(k) || k < 1) throw new PlanError("invalid_option", `k must be >= 1: ${k}`);
      return fromDayNumber(addN(rollN(toDayNumber(start)), k - 1));
    },
    countWorkdays: (from, to) => {
      const a = toDayNumber(from);
      const b = toDayNumber(to);
      let count = 0;
      for (let n = a; n <= b; n += 1) if (workdayN(n)) count += 1;
      return count;
    },
  };
}
