import assert from "node:assert/strict";
import { test } from "node:test";
import { cascade, createsCycle, type Link, type LinkedItem } from "./deps.ts";

const cal = { workDays: [1, 2, 3, 4, 5], holidays: ["2027-01-01"] };
const it = (id: string, startDate: string, dueDate = startDate, extra: Partial<LinkedItem> = {}): LinkedItem => ({ id, startDate, dueDate, fixed: false, milestone: false, ...extra });
const show = (r: { items: LinkedItem[] }) => r.items.map((i) => `${i.id}:${i.startDate}~${i.dueDate}`);

test("successors are pushed past weekends and holidays and keep their working length", () => {
  const items = [it("a", "2026-12-28", "2026-12-31"), it("b", "2026-12-29", "2026-12-30"), it("c", "2027-01-05")];
  const links: Link[] = [{ from: "a", to: "b", lag: 0 }, { from: "b", to: "c", lag: 0 }];
  assert.deepEqual(show(cascade(items, links, cal, ["a"])), ["a:2026-12-28~2026-12-31", "b:2027-01-04~2027-01-05", "c:2027-01-06~2027-01-06"]);
});

test("never pulls earlier; lag -1 allows the same day", () => {
  const items = [it("a", "2026-12-21"), it("b", "2026-12-21"), it("c", "2026-12-28")];
  const links: Link[] = [{ from: "a", to: "b", lag: -1 }, { from: "b", to: "c", lag: 0 }];
  assert.deepEqual(show(cascade(items, links, cal, ["a"])), show({ items }));
});

test("the latest predecessor wins and a milestone stays one day", () => {
  const items = [it("a", "2026-12-21"), it("b", "2026-12-24"), it("m", "2026-12-22", "2026-12-22", { milestone: true })];
  const r = cascade(items, [{ from: "a", to: "m", lag: 0 }, { from: "b", to: "m", lag: 1 }], cal, ["a", "b"]);
  assert.equal(show(r)[2], "m:2026-12-28~2026-12-28");
});

test("fixed items do not move and are reported; unrelated violations are left alone", () => {
  const items = [it("a", "2026-12-24"), it("b", "2026-12-22", "2026-12-22", { fixed: true }), it("x", "2026-12-30"), it("y", "2026-12-21")];
  const r = cascade(items, [{ from: "a", to: "b", lag: 0 }, { from: "x", to: "y", lag: 0 }], cal, ["a"]);
  assert.deepEqual(r.violations, [{ from: "a", to: "b" }]);
  assert.deepEqual(show(r), show({ items }));
});

test("cycles are detected before and during", () => {
  const links: Link[] = [{ from: "a", to: "b", lag: 0 }, { from: "b", to: "c", lag: 0 }];
  assert.equal(createsCycle(links, "c", "a"), true);
  assert.equal(createsCycle(links, "a", "a"), true);
  assert.equal(createsCycle(links, "a", "c"), false);
  assert.throws(() => cascade([it("a", "2026-12-21"), it("b", "2026-12-21")], [{ from: "a", to: "b", lag: 0 }, { from: "b", to: "a", lag: 0 }], cal, ["a"]));
});
