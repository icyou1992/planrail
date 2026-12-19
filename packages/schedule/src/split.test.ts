import assert from "node:assert/strict";
import { test } from "node:test";
import { splitOutline, splitTree, PlanError, type PlanNode } from "./index.ts";

const outline: PlanNode[] = [
  { title: "A", children: [{ title: "A1" }, { title: "A2" }, { title: "A3", weight: 2 }] },
  { title: "B", children: [{ title: "B1" }] },
  { title: "C" },
];

const summary = (units: ReturnType<typeof splitOutline>) => units.map((u) => [u.id, u.title, u.weight]);

test("level split: a unit per node at that depth; shallower leaves stay as one unit", () => {
  assert.deepEqual(summary(splitOutline(outline, { mode: "level", level: 1 })), [["u1", "A", 4], ["u2", "B", 1], ["u3", "C", 1]]);
  assert.deepEqual(summary(splitOutline(outline, { mode: "level", level: 2 })), [
    ["u1", "A1", 1], ["u2", "A2", 1], ["u3", "A3", 2], ["u4", "B1", 1], ["u5", "C", 1],
  ]);
});

test("equal split: contiguous groups with similar total weight, never empty", () => {
  assert.deepEqual(summary(splitOutline(outline, { mode: "equal", count: 2 })), [["u1", "A1 – A3", 4], ["u2", "B1 – C", 2]]);
  const many = splitOutline(outline, { mode: "equal", count: 10 });
  assert.equal(many.length, 5);
  assert.ok(many.every((u) => u.weight > 0));
  const all = splitOutline(outline, { mode: "equal", count: 1 });
  assert.deepEqual(summary(all), [["u1", "A1 – C", 6]]);
});

test("manual split: sizes must cover every leaf exactly", () => {
  assert.deepEqual(
    summary(splitOutline(outline, { mode: "manual", groups: [{ title: "x", leaves: 2 }, { title: "y", leaves: 3 }] })),
    [["u1", "x", 2], ["u2", "y", 4]],
  );
  assert.throws(
    () => splitOutline(outline, { mode: "manual", groups: [{ title: "x", leaves: 2 }] }),
    (e) => e instanceof PlanError && e.code === "split_mismatch",
  );
  assert.throws(
    () => splitOutline(outline, { mode: "manual", groups: [{ title: "x", leaves: 0 }, { title: "y", leaves: 5 }] }),
    (e) => e instanceof PlanError && e.code === "split_mismatch",
  );
});

test("empty outline and bad weights are rejected", () => {
  assert.throws(() => splitOutline([], { mode: "level", level: 1 }), (e) => e instanceof PlanError && e.code === "empty_outline");
  assert.throws(() => splitOutline([{ title: "x", weight: 0 }], { mode: "level", level: 1 }), (e) => e instanceof PlanError && e.code === "invalid_option");
  assert.throws(() => splitOutline(outline, { mode: "equal", count: 0 }), (e) => e instanceof PlanError && e.code === "invalid_option");
});

test("splitTree keeps the levels above the work packages", () => {
  const nodes = [{ title: "A", children: [{ title: "A1", children: [{ title: "a" }, { title: "b" }] }, { title: "A2" }] }, { title: "B" }];
  const t = splitTree(nodes, { mode: "level", level: 3 });
  assert.deepEqual(t.phases, [{ id: "p1", title: "A", parentId: null }, { id: "p2", title: "A1", parentId: "p1" }]);
  assert.deepEqual(t.units.map((u) => [u.title, u.parentId]), [["a", "p2"], ["b", "p2"], ["A2", "p1"], ["B", null]]);
  assert.equal(splitTree(nodes, { mode: "level", level: 1 }).phases.length, 0);
  assert.ok(splitTree(nodes, { mode: "equal", count: 2 }).units.every((u) => u.parentId === null));
});
