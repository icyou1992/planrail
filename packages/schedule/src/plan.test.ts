import assert from "node:assert/strict";
import { test } from "node:test";
import { MON_FRI, compileCalendar, planUnits, toDayNumber, PlanError, type Unit } from "./index.ts";

const calendar = { workDays: MON_FRI };
const unit = (id: string, weight = 1): Unit => ({ id, title: id, weight });
const dates = (r: ReturnType<typeof planUnits>) => r.items.map((i) => [i.unitId, i.startDate, i.dueDate]);

test("end-date mode splits working days by cumulative weight", () => {
  const r = planUnits([unit("u1"), unit("u2"), unit("u3")], { start: "2026-12-18", end: "2026-12-25", calendar });
  assert.equal(r.workdays, 6);
  assert.deepEqual(dates(r), [["u1", "2026-12-18", "2026-12-21"], ["u2", "2026-12-22", "2026-12-23"], ["u3", "2026-12-24", "2026-12-25"]]);
  assert.equal(r.endDate, "2026-12-25");
});

test("heavier units get more days", () => {
  const r = planUnits([unit("u1", 3), unit("u2", 1)], { start: "2026-12-18", end: "2026-12-23", calendar });
  assert.deepEqual(dates(r), [["u1", "2026-12-18", "2026-12-22"], ["u2", "2026-12-23", "2026-12-23"]]);
});

test("more units than working days: units share days instead of being dropped", () => {
  const r = planUnits([unit("a"), unit("b"), unit("c"), unit("d")], { start: "2026-12-18", end: "2026-12-18", calendar });
  assert.deepEqual(dates(r), [["a", "2026-12-18", "2026-12-18"], ["b", "2026-12-18", "2026-12-18"], ["c", "2026-12-18", "2026-12-18"], ["d", "2026-12-18", "2026-12-18"]]);
});

test("pace mode derives the end date from weight per working day", () => {
  const r = planUnits([unit("u1", 2), unit("u2", 2), unit("u3", 2)], { start: "2026-12-18", weightPerWorkday: 2, calendar });
  assert.deepEqual(dates(r), [["u1", "2026-12-18", "2026-12-18"], ["u2", "2026-12-21", "2026-12-21"], ["u3", "2026-12-22", "2026-12-22"]]);
  assert.equal(r.endDate, "2026-12-22");
});

test("holidays and a weekend start are never scheduled", () => {
  const r = planUnits([unit("u1"), unit("u2"), unit("u3")], { start: "2026-12-19", end: "2026-12-25", calendar: { workDays: MON_FRI, holidays: ["2026-12-21"] } });
  const cal = compileCalendar({ workDays: MON_FRI, holidays: ["2026-12-21"] });
  for (const item of r.items) {
    assert.ok(cal.isWorkday(item.startDate) && cal.isWorkday(item.dueDate), `${item.unitId} landed on a day off`);
  }
  assert.equal(r.items[0]?.startDate, "2026-12-22");
});

test("exactly one of end / weightPerWorkday is required", () => {
  assert.throws(() => planUnits([unit("u1")], { start: "2026-12-18", calendar }), (e) => e instanceof PlanError && e.code === "invalid_option");
  assert.throws(() => planUnits([unit("u1")], { start: "2026-12-18", end: "2026-12-25", weightPerWorkday: 1, calendar }), (e) => e instanceof PlanError && e.code === "invalid_option");
  assert.throws(() => planUnits([unit("u1")], { start: "2026-12-18", end: "2026-12-17", calendar }), (e) => e instanceof PlanError && e.code === "invalid_option");
});

test("pins override one item only and mark it locked", () => {
  const r = planUnits([unit("u1"), unit("u2"), unit("u3")], { start: "2026-12-18", end: "2026-12-25", calendar, pins: { u2: "2026-12-30", u3: "2026-12-18" } });
  assert.deepEqual(dates(r), [["u1", "2026-12-18", "2026-12-21"], ["u2", "2026-12-22", "2026-12-30"], ["u3", "2026-12-18", "2026-12-18"]]);
  assert.deepEqual(r.items.map((i) => i.locked), [false, true, true]);
  assert.throws(() => planUnits([unit("u1")], { start: "2026-12-18", end: "2026-12-25", calendar, pins: { nope: "2026-12-30" } }), (e) => e instanceof PlanError && e.code === "unknown_unit");
});

test("no units → empty plan, not an error", () => {
  assert.deepEqual(planUnits([], { start: "2026-12-18", end: "2026-12-25", calendar }), { items: [], workdays: 0, endDate: null });
});

// 무작위 입력에서도 항상 성립해야 하는 성질 (고정 시드라 재현 가능).
test("invariants hold for 300 random plans", () => {
  let seed = 20261218;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const cal = compileCalendar({ workDays: [1, 2, 3, 4, 5], holidays: ["2026-12-25", "2027-01-01"] });
  for (let t = 0; t < 300; t += 1) {
    const n = 1 + Math.floor(rand() * 12);
    const units = Array.from({ length: n }, (_, i) => unit(`u${i + 1}`, 1 + Math.floor(rand() * 5)));
    const start = `2026-12-${String(1 + Math.floor(rand() * 28)).padStart(2, "0")}`;
    const spanDays = Math.floor(rand() * 40);
    const end = `${2026 + Math.floor((11 + (spanDays + 1) / 30))}-01-15`;
    const opts = { start, end: end > start ? end : "2027-02-01", calendar: { workDays: [1, 2, 3, 4, 5], holidays: ["2026-12-25", "2027-01-01"] } };
    const r = planUnits(units, opts);
    let prevDue = -Infinity;
    for (const item of r.items) {
      const s = toDayNumber(item.startDate);
      const d = toDayNumber(item.dueDate);
      assert.ok(s <= d, "start <= due");
      assert.ok(d >= prevDue, "due dates never go backwards");
      assert.ok(cal.isWorkday(item.startDate) && cal.isWorkday(item.dueDate), "only working days");
      assert.ok(d <= toDayNumber(cal.rollForward(opts.end)) , "inside the window");
      prevDue = d;
    }
    assert.equal(r.items.length, n);
  }
});

// ---- 교차 리뷰(2026-12-18) 반영 시험 ----

test("pace mode rounds the number of working days up, not down", () => {
  const r = planUnits([unit("u1"), unit("u2"), unit("u3")], { start: "2026-12-18", weightPerWorkday: 2, calendar });
  assert.equal(r.workdays, 2);
  assert.equal(r.endDate, "2026-12-21");
});

test("fractional weights do not slip a unit into the next day (float tolerance)", () => {
  // (0.1+0.2)/(0.1+0.2+0.1)*4 는 수학적으로 정확히 3인데 부동소수점에서는 3.0000000000000004 가 된다.
  const r = planUnits([unit("u1", 0.1), unit("u2", 0.2), unit("u3", 0.1)], { start: "2026-12-18", end: "2026-12-23", calendar });
  assert.equal(r.workdays, 4);
  assert.deepEqual(r.items.map((i) => [i.unitId, i.dueDate]), [["u1", "2026-12-18"], ["u2", "2026-12-22"], ["u3", "2026-12-23"]]);
});

test("bad weights and duplicate ids are refused up front", () => {
  const run = (units: Unit[]) => planUnits(units, { start: "2026-12-18", end: "2026-12-24", calendar });
  for (const w of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => run([unit("u1", w), unit("u2")]), (e) => e instanceof PlanError && e.code === "invalid_option", `weight ${w}`);
  }
  assert.throws(() => run([unit("u1"), unit("u1")]), (e) => e instanceof PlanError && e.code === "duplicate_unit");
});

test("a pinned date may be a weekend (e.g. a Saturday exam) — that is allowed on purpose", () => {
  const r = planUnits([unit("u1")], { start: "2026-12-18", end: "2026-12-25", calendar, pins: { u1: "2026-12-19" } });
  assert.equal(r.items[0]?.dueDate, "2026-12-19");
});
