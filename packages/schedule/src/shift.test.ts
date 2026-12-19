import assert from "node:assert/strict";
import { test } from "node:test";
import { MON_FRI, planUnits, shiftPlan, type PlanItem, type Unit } from "./index.ts";

const calendar = { workDays: MON_FRI };
const unit = (id: string): Unit => ({ id, title: id, weight: 1 });
const base = (): PlanItem[] => planUnits([unit("u1"), unit("u2"), unit("u3")], { start: "2026-12-18", end: "2026-12-25", calendar }).items;
// u1 12-18→12-21, u2 12-22→12-23, u3 12-24→12-25
const span = (items: PlanItem[]) => items.map((i) => [i.unitId, i.startDate, i.dueDate]);

function ok(r: ReturnType<typeof shiftPlan>) {
  assert.ok(r.ok, `expected ok, got ${JSON.stringify(r)}`);
  return r;
}

test("remaining items move by working days; earlier ones stay", () => {
  const r = ok(shiftPlan(base(), { from: "2026-12-22", workdays: 2, calendar }));
  assert.deepEqual(span(r.items), [["u1", "2026-12-18", "2026-12-21"], ["u2", "2026-12-24", "2026-12-25"], ["u3", "2026-12-28", "2026-12-29"]]);
  assert.deepEqual(r.conflicts, []);
});

test("done items never move", () => {
  const items = base().map((i) => (i.unitId === "u2" ? { ...i, done: true } : i));
  const r = ok(shiftPlan(items, { from: "2026-12-18", workdays: 3, calendar }));
  assert.deepEqual(span(r.items).filter(([id]) => id === "u2"), [["u2", "2026-12-22", "2026-12-23"]]);
  assert.equal(r.items.find((i) => i.unitId === "u2")?.done, true);
});

test("an item already under way keeps its start and only its due date moves", () => {
  const r = ok(shiftPlan(base(), { from: "2026-12-21", workdays: 2, calendar }));
  assert.deepEqual(span(r.items)[0], ["u1", "2026-12-18", "2026-12-23"]);
});

test("locked items stay put and the clash is reported, not auto-resolved", () => {
  const items = base();
  items[1] = { ...(items[1] as PlanItem), locked: true, startDate: "2026-12-22", dueDate: "2026-12-22" };
  const r = ok(shiftPlan(items, { from: "2026-12-18", workdays: 3, calendar }));
  assert.equal(r.items[1]?.dueDate, "2026-12-22");
  assert.deepEqual(r.conflicts, [{ lockedId: "u2", itemId: "u1" }]);
});

test("running past the plan end is flagged; the end is never extended", () => {
  const r = ok(shiftPlan(base(), { from: "2026-12-22", workdays: 2, calendar, planEnd: "2026-12-25" }));
  assert.deepEqual(r.overflow, ["u3"]);
  assert.ok(r.items.every((i) => i.startDate <= i.dueDate));
});

test("pulling earlier cannot cross the lower bound", () => {
  assert.deepEqual(shiftPlan(base(), { from: "2026-12-18", workdays: -3, calendar, notBefore: "2026-12-18" }), { ok: false, reason: "before_limit" });
  const r = ok(shiftPlan(base(), { from: "2026-12-24", workdays: -1, calendar, notBefore: "2026-12-18" }));
  assert.deepEqual(span(r.items)[2], ["u3", "2026-12-23", "2026-12-24"]);
});

test("a started item pulled earlier never ends before it started", () => {
  const items = base();
  items[0] = { ...(items[0] as PlanItem), startDate: "2026-12-21", dueDate: "2026-12-22" };
  const r = ok(shiftPlan(items, { from: "2026-12-22", workdays: -2, calendar }));
  assert.deepEqual(span(r.items)[0], ["u1", "2026-12-21", "2026-12-21"]);
});

test("zero shift and empty plans are no-ops; input is not mutated", () => {
  const items = base();
  const snapshot = JSON.stringify(items);
  const r = ok(shiftPlan(items, { from: "2026-12-18", workdays: 0, calendar }));
  assert.equal(JSON.stringify(r.items), snapshot);
  assert.equal(JSON.stringify(items), snapshot);
  assert.deepEqual(ok(shiftPlan([], { from: "2026-12-18", workdays: 4, calendar })).items, []);
});

// ---- 교차 리뷰(2026-12-18) 반영 시험 ----

test("pulling an under-way item earlier is checked against the dates that actually moved", () => {
  const items: PlanItem[] = [{ unitId: "u1", title: "u1", weight: 1, startDate: "2026-12-18", dueDate: "2026-12-23", locked: false, done: false }];
  const r = ok(shiftPlan(items, { from: "2026-12-21", workdays: -1, calendar, notBefore: "2026-12-21" }));
  assert.deepEqual(span(r.items), [["u1", "2026-12-18", "2026-12-22"]]);
  // 옮긴 마감이 하한 앞이면 여전히 막는다
  assert.deepEqual(shiftPlan(items, { from: "2026-12-21", workdays: -3, calendar, notBefore: "2026-12-21" }), { ok: false, reason: "before_limit" });
});

test("pulling a later item in front of a locked one is reported as a conflict too", () => {
  const items: PlanItem[] = [
    { unitId: "u1", title: "u1", weight: 1, startDate: "2026-12-18", dueDate: "2026-12-22", locked: true, done: false },
    { unitId: "u2", title: "u2", weight: 1, startDate: "2026-12-23", dueDate: "2026-12-24", locked: false, done: false },
  ];
  const r = ok(shiftPlan(items, { from: "2026-12-23", workdays: -3, calendar }));
  assert.deepEqual(span(r.items), [["u1", "2026-12-18", "2026-12-22"], ["u2", "2026-12-18", "2026-12-21"]]);
  assert.deepEqual(r.conflicts, [{ lockedId: "u1", itemId: "u2" }]);
});

test("a locked item that is already done never produces conflicts", () => {
  const items = base();
  items[1] = { ...(items[1] as PlanItem), locked: true, done: true, startDate: "2026-12-22", dueDate: "2026-12-22" };
  const r = ok(shiftPlan(items, { from: "2026-12-18", workdays: 3, calendar }));
  assert.deepEqual(r.conflicts, []);
});
