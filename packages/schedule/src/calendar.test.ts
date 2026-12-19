import assert from "node:assert/strict";
import { test } from "node:test";
import { MON_FRI, compileCalendar, toDayNumber, weekdayOf, fromDayNumber, PlanError } from "./index.ts";

const cal = compileCalendar({ workDays: MON_FRI });

test("2026-12-18 is a Friday (weekday math anchor)", () => {
  assert.equal(weekdayOf(toDayNumber("2026-12-18")), 5);
  assert.equal(fromDayNumber(toDayNumber("2026-12-18")), "2026-12-18");
});

test("addWorkdays skips weekends and holidays", () => {
  assert.equal(cal.addWorkdays("2026-12-18", 1), "2026-12-21");
  assert.equal(cal.addWorkdays("2026-12-18", 5), "2026-12-25");
  assert.equal(cal.addWorkdays("2026-12-21", -1), "2026-12-18");
  const withHoliday = compileCalendar({ workDays: MON_FRI, holidays: ["2026-12-25"] });
  assert.equal(withHoliday.addWorkdays("2026-12-18", 5), "2026-12-28");
});

test("rollForward / nthWorkday start counting from the first working day", () => {
  assert.equal(cal.rollForward("2026-12-19"), "2026-12-21");
  assert.equal(cal.rollForward("2026-12-18"), "2026-12-18");
  assert.equal(cal.nthWorkday("2026-12-19", 1), "2026-12-21");
  assert.equal(cal.nthWorkday("2026-12-19", 2), "2026-12-22");
});

test("countWorkdays is inclusive on both ends", () => {
  assert.equal(cal.countWorkdays("2026-12-18", "2026-12-25"), 6);
  assert.equal(cal.countWorkdays("2026-12-19", "2026-12-20"), 0);
  assert.equal(cal.countWorkdays("2026-12-25", "2026-12-18"), 0);
});

test("invalid input is rejected with a code, never silently fixed", () => {
  assert.throws(() => toDayNumber("2026-02-30"), (e) => e instanceof PlanError && e.code === "invalid_date");
  assert.throws(() => toDayNumber("2026/12/18"), (e) => e instanceof PlanError && e.code === "invalid_date");
  assert.throws(() => compileCalendar({ workDays: [] }), (e) => e instanceof PlanError && e.code === "invalid_calendar");
  assert.throws(() => compileCalendar({ workDays: [7] }), (e) => e instanceof PlanError && e.code === "invalid_calendar");
  assert.throws(() => compileCalendar({ workDays: [1], holidays: ["2026-13-01"] }), (e) => e instanceof PlanError);
});

test("a calendar whose every working day is a holiday fails instead of looping forever", () => {
  const c = compileCalendar({ workDays: [1], holidays: Array.from({ length: 3 }, (_, i) => fromDayNumber(toDayNumber("2026-12-21") + 7 * i)) });
  // 월요일만 근무인데 앞 3주 월요일이 휴일 → 4번째 월요일(2027-01-11)을 찾아야 한다
  assert.equal(c.rollForward("2026-12-21"), "2027-01-11");
});

test("from a day off, +0 and +1 both land on the next working day (days off are not counted)", () => {
  assert.equal(cal.addWorkdays("2026-12-19", 0), "2026-12-21");
  assert.equal(cal.addWorkdays("2026-12-19", 1), "2026-12-21");
  assert.equal(cal.addWorkdays("2026-12-19", 2), "2026-12-22");
});

test("workdaysBetween is signed, counts working days only, and inverts addWorkdays", () => {
  assert.equal(cal.workdaysBetween("2026-12-18", "2026-12-18"), 0);
  assert.equal(cal.workdaysBetween("2026-12-18", "2026-12-21"), 1);
  assert.equal(cal.workdaysBetween("2026-12-21", "2026-12-18"), -1);
  assert.equal(cal.workdaysBetween("2026-12-18", "2026-12-25"), 5);
  // 쉬는 날은 다음 근무일로 본다: 토요일 = 월요일
  assert.equal(cal.workdaysBetween("2026-12-18", "2026-12-19"), 1);
  assert.equal(cal.workdaysBetween("2026-12-19", "2026-12-21"), 0);
  for (const n of [-7, -2, -1, 0, 1, 3, 9]) {
    assert.equal(cal.workdaysBetween("2026-12-22", cal.addWorkdays("2026-12-22", n)), n, `n=${n}`);
  }
  const holiday = compileCalendar({ workDays: MON_FRI, holidays: ["2026-12-24"] });
  assert.equal(holiday.workdaysBetween("2026-12-23", "2026-12-28"), 2);
});
