import assert from "node:assert/strict";
import { test } from "node:test";
import { MON_FRI, PlanError, applyExceptions, planUnits, type Unit } from "./index.ts";

const units: Unit[] = ["u1", "u2", "u3"].map((id) => ({ id, title: id, weight: 1 }));

test("skip removes the unit and the plan re-spreads over the remaining ones", () => {
  const { units: kept } = applyExceptions(units, [{ type: "skip", unitId: "u2" }]);
  assert.deepEqual(kept.map((u) => u.id), ["u1", "u3"]);
  const plan = planUnits(kept, { start: "2026-12-18", end: "2026-12-23", calendar: { workDays: MON_FRI } });
  assert.deepEqual(plan.items.map((i) => [i.unitId, i.startDate, i.dueDate]), [["u1", "2026-12-18", "2026-12-21"], ["u3", "2026-12-22", "2026-12-23"]]);
});

test("repeat inserts numbered copies right after the original", () => {
  const { units: out } = applyExceptions(units, [{ type: "repeat", unitId: "u1", times: 2 }]);
  assert.deepEqual(out.map((u) => [u.id, u.round ?? 1]), [["u1", 1], ["u1~r2", 2], ["u1~r3", 3], ["u2", 1], ["u3", 1]]);
  assert.equal(units[0]?.round, undefined, "input is not mutated");
});

test("setDue becomes a pin that planUnits locks", () => {
  const { units: out, pins } = applyExceptions(units, [{ type: "setDue", unitId: "u3", date: "2026-12-30" }]);
  assert.deepEqual(pins, { u3: "2026-12-30" });
  const plan = planUnits(out, { start: "2026-12-18", end: "2026-12-25", calendar: { workDays: MON_FRI }, pins });
  const u3 = plan.items.find((i) => i.unitId === "u3");
  assert.equal(u3?.dueDate, "2026-12-30");
  assert.equal(u3?.locked, true);
});

test("contradicting or unknown exceptions are refused", () => {
  const code = (fn: () => unknown) => {
    try { fn(); } catch (e) { return e instanceof PlanError ? e.code : "other"; }
    return "none";
  };
  assert.equal(code(() => applyExceptions(units, [{ type: "skip", unitId: "u1" }, { type: "repeat", unitId: "u1" }])), "conflicting_exceptions");
  assert.equal(code(() => applyExceptions(units, [{ type: "skip", unitId: "u1" }, { type: "setDue", unitId: "u1", date: "2026-12-30" }])), "conflicting_exceptions");
  assert.equal(code(() => applyExceptions(units, [{ type: "setDue", unitId: "u1", date: "2026-12-30" }, { type: "setDue", unitId: "u1", date: "2026-12-31" }])), "conflicting_exceptions");
  assert.equal(code(() => applyExceptions(units, [{ type: "skip", unitId: "zzz" }])), "unknown_unit");
  assert.equal(code(() => applyExceptions(units, [{ type: "setDue", unitId: "u1", date: "2026-02-30" }])), "invalid_date");
  assert.equal(code(() => applyExceptions(units, [{ type: "repeat", unitId: "u1", times: 0 }])), "invalid_option");
});

// ---- 교차 리뷰(2026-12-18) 반영 시험 ----

test("applying a repeat to an already-repeated unit never reuses an id", () => {
  const once = applyExceptions(units, [{ type: "repeat", unitId: "u1" }]).units;
  const twice = applyExceptions(once, [{ type: "repeat", unitId: "u1" }]).units;
  const ids = twice.map((u) => u.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids.join(",")}`);
  assert.deepEqual(twice.filter((u) => u.id.startsWith("u1")).map((u) => u.round ?? 1), [1, 3, 2]);
});

test("repeat + setDue on one unit is ambiguous and refused; duplicate input ids are refused", () => {
  const code = (fn: () => unknown) => {
    try { fn(); } catch (e) { return e instanceof PlanError ? e.code : "other"; }
    return "none";
  };
  assert.equal(code(() => applyExceptions(units, [{ type: "repeat", unitId: "u1" }, { type: "setDue", unitId: "u1", date: "2026-12-25" }])), "conflicting_exceptions");
  assert.equal(code(() => applyExceptions([...units, units[0] as Unit], [])), "duplicate_unit");
});
