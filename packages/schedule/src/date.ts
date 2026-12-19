import { PlanError } from "./errors.ts";

// 날짜는 항상 "YYYY-MM-DD" 문자열이다. 현지 시간대·Date 현재 시각을 쓰지 않으므로
// 서버·브라우저·시간대가 달라도 같은 입력은 같은 결과가 나온다.
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** 1970-01-01 = 0 인 일 번호. 존재하지 않는 날짜(2026-02-30)는 거부한다. */
export function toDayNumber(date: string): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new PlanError("invalid_date", `not a YYYY-MM-DD date: ${JSON.stringify(date)}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    throw new PlanError("invalid_date", `no such calendar date: ${date}`);
  }
  return Math.floor(ms / MS_PER_DAY);
}

export function fromDayNumber(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** 0=일 … 6=토. 1970-01-01(일 번호 0)은 목요일이다. */
export function weekdayOf(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

export function isValidDate(date: string): boolean {
  try {
    toDayNumber(date);
    return true;
  } catch {
    return false;
  }
}

export function compareDates(a: string, b: string): number {
  return toDayNumber(a) - toDayNumber(b);
}
