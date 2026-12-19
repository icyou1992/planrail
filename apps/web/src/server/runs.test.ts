import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { AppError } from "./errors";
import { percentOf } from "../lib/tree";
import { moveItem, setNote, timeline, toggleItem, getRun } from "./runs";
import { assignTemplate, cleanSplit, createTargets, createTemplate, previewTemplate } from "./templates";
import { tempDb } from "./testdb";

const t = tempDb();
const db = t.db;
after(() => t.cleanup());

const OUTLINE = "1. Kickoff\n1.1 Requirements\n1.2 Configuration\n2. Review\n2.1 Training\n2.2 Go-live";
const code = (c: string) => (e: unknown) => e instanceof AppError && e.code === c;

let templateId = "";
let targetIds: string[] = [];

test("pasting an outline previews the units and saving applies the same checks", async () => {
  const preview = previewTemplate(OUTLINE, { mode: "level", level: 2 });
  assert.deepEqual(preview.units.map((u) => u.title), ["Requirements", "Configuration", "Training", "Go-live"]);

  assert.throws(() => previewTemplate("", { mode: "level", level: 1 }), code("empty_outline"));
  assert.throws(() => previewTemplate(OUTLINE, { mode: "manual", groups: [{ title: "x", leaves: 1 }] }), code("invalid_input"));
  await assert.rejects(createTemplate(db, { name: "  ", outlineText: OUTLINE, split: { mode: "level", level: 2 } }), code("invalid_input"));
  await assert.rejects(createTemplate(db, { name: "x", outlineText: OUTLINE, split: { mode: "level", level: 2 }, workDays: [9] }), code("invalid_input"));
  assert.equal(await db.template.count(), 0, "failed saves leave nothing behind");

  const saved = await createTemplate(db, { name: "Customer onboarding", outlineText: OUTLINE, split: { mode: "level", level: 2 } });
  assert.equal(saved.unitCount, 4);
  templateId = saved.id;
});

test("one template assigned to five targets gives five independent runs with the engine's dates", async () => {
  const created = await createTargets(db, ["Acme", "Globex", "Initech", "Umbrella", "Hooli", "acme", "  "]);
  assert.equal(created.created.length, 5, "case-insensitive duplicates and blanks are dropped");
  assert.deepEqual(created.duplicates, ["acme"]);
  targetIds = created.created.map((c) => c.id);

  const res = await assignTemplate(db, { templateId, targetIds, startDate: "2026-12-21", endDate: "2027-01-15" });
  assert.equal(res.created.length, 5);
  assert.deepEqual(res.skipped, []);

  const rows = await timeline(db);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.targetName), ["Acme", "Globex", "Hooli", "Initech", "Umbrella"]);
  const first = rows[0]!;
  assert.deepEqual(first.items.filter((i) => i.kind === "task").map((i) => [i.unitId, i.startDate, i.dueDate]), [
    ["u1", "2026-12-21", "2026-12-25"],
    ["u2", "2026-12-28", "2027-01-01"],
    ["u3", "2027-01-04", "2027-01-08"],
    ["u4", "2027-01-11", "2027-01-15"],
  ]);
});

test("assigning again skips targets that already have the plan; bad input creates nothing", async () => {
  const again = await assignTemplate(db, { templateId, targetIds: targetIds.slice(0, 2), startDate: "2026-12-21", endDate: "2027-01-15" });
  assert.equal(again.created.length, 0);
  assert.equal(again.skipped.length, 2);
  await assert.rejects(assignTemplate(db, { templateId, targetIds: ["nope"], startDate: "2026-12-21", endDate: "2027-01-15" }), code("not_found"));
  await assert.rejects(assignTemplate(db, { templateId: "nope", targetIds, startDate: "2026-12-21", endDate: "2027-01-15" }), code("not_found"));
  await assert.rejects(assignTemplate(db, { templateId, targetIds, startDate: "2027-01-15", endDate: "2026-12-21" }), code("invalid_input"));
  await assert.rejects(assignTemplate(db, { templateId, targetIds, startDate: "2026-02-30", endDate: "2027-01-15" }), code("invalid_input"));
  assert.equal(await db.run.count(), 5);
});

test("dragging a bar moves that item and everything after it, on this target only, and it persists", async () => {
  const [acme, globex] = (await timeline(db)).filter((r) => r.targetName === "Acme" || r.targetName === "Globex");
  assert.ok(acme && globex);
  const res = await moveItem(db, { runId: acme.runId, unitId: "u2", newStartDate: "2026-12-30" });
  assert.deepEqual({ ...res, previous: res.previous.length }, { moved: true, conflicts: [], overflow: ["u4"], previous: 3 });

  const after = (await timeline(db)).find((r) => r.runId === acme.runId)!;
  assert.deepEqual(after.items.filter((i) => i.kind === "task").map((i) => [i.unitId, i.startDate, i.dueDate]), [
    ["u1", "2026-12-21", "2026-12-25"],
    ["u2", "2026-12-30", "2027-01-05"],
    ["u3", "2027-01-06", "2027-01-12"],
    ["u4", "2027-01-13", "2027-01-19"],
  ]);
  const other = (await timeline(db)).find((r) => r.runId === globex.runId)!;
  assert.deepEqual(other.items, globex.items, "other targets are untouched");
  assert.equal(after.endDate, "2027-01-15", "the plan end is never stretched; the overflow is only reported");
});

test("dropping on the same working day is a no-op; done and locked items refuse to move", async () => {
  const run = (await timeline(db)).find((r) => r.targetName === "Globex")!;
  const none = { moved: false, conflicts: [], overflow: [], previous: [] };
  assert.deepEqual(await moveItem(db, { runId: run.runId, unitId: "u2", newStartDate: "2026-12-28" }), none);
  await toggleItem(db, { runId: run.runId, unitId: "u1", done: true });
  await assert.rejects(moveItem(db, { runId: run.runId, unitId: "u1", newStartDate: "2026-12-23" }), code("conflict"));
  await db.runItem.update({ where: { runId_unitId: { runId: run.runId, unitId: "u3" } }, data: { locked: true } });
  await assert.rejects(moveItem(db, { runId: run.runId, unitId: "u3", newStartDate: "2027-01-06" }), code("conflict"));
  await assert.rejects(moveItem(db, { runId: run.runId, unitId: "u2", newStartDate: "not-a-date" }), code("invalid_input"));
  await assert.rejects(moveItem(db, { runId: run.runId, unitId: "zzz", newStartDate: "2026-12-30" }), code("not_found"));
  await assert.rejects(moveItem(db, { runId: "nope", unitId: "u2", newStartDate: "2026-12-30" }), code("not_found"));
});

test("moving an item ahead of a locked later one is reported as a conflict, not silently fixed", async () => {
  const run = (await timeline(db)).find((r) => r.targetName === "Globex")!; // u3 is locked above
  const res = await moveItem(db, { runId: run.runId, unitId: "u2", newStartDate: "2027-01-06" });
  assert.equal(res.moved, true);
  assert.deepEqual(res.conflicts, [{ from: "u2", to: "u3" }]);
  const after = (await getRun(db, run.runId)).items.find((i) => i.unitId === "u3")!;
  assert.equal(after.dueDate, "2027-01-08", "the locked item stays where it was");
});

test("progress is weighted by work amount and follows the checkboxes", async () => {
  assert.equal(percentOf([]), 0);
  assert.equal(percentOf([{ kind: "task", weight: 3, progress: 100 }, { kind: "task", weight: 1, progress: 0 }, { kind: "milestone", weight: 1, progress: 100 }]), 75);
  const run = (await timeline(db)).find((r) => r.targetName === "Hooli")!;
  assert.equal(run.percent, 0);
  await toggleItem(db, { runId: run.runId, unitId: "u1", done: true });
  await toggleItem(db, { runId: run.runId, unitId: "u2", done: true });
  assert.equal((await timeline(db)).find((r) => r.targetName === "Hooli")!.percent, 50);
  await toggleItem(db, { runId: run.runId, unitId: "u2", done: false });
  assert.equal((await timeline(db)).find((r) => r.targetName === "Hooli")!.percent, 25);
  await assert.rejects(toggleItem(db, { runId: run.runId, unitId: "zzz", done: true }), code("not_found"));
});

test("notes are stored per run and length-limited", async () => {
  const run = (await timeline(db))[0]!;
  await setNote(db, { runId: run.runId, note: "internal only" });
  assert.equal((await getRun(db, run.runId)).internalNote, "internal only");
  await assert.rejects(setNote(db, { runId: run.runId, note: "x".repeat(5001) }), code("invalid_input"));
  await assert.rejects(setNote(db, { runId: "nope", note: "x" }), code("not_found"));
});

test("split settings from the browser are reduced to known, bounded fields; holiday lists are capped", async () => {
  assert.deepEqual(cleanSplit({ mode: "level", level: 2, junk: "x".repeat(1_000_000) }), { mode: "level", level: 2 });
  assert.deepEqual(cleanSplit({ mode: "equal", count: 4, extra: 1 }), { mode: "equal", count: 4 });
  assert.deepEqual(cleanSplit({ mode: "manual", groups: [{ title: "A", leaves: 2, x: 1 }] }), { mode: "manual", groups: [{ title: "A", leaves: 2 }] });
  for (const bad of [null, {}, { mode: "level", level: 4 }, { mode: "level", level: "2" }, { mode: "equal", count: 0 }, { mode: "equal", count: 201 }, { mode: "equal", count: 1.5 }, { mode: "manual", groups: [] }, { mode: "manual", groups: [{ title: "", leaves: 1 }] }, { mode: "manual", groups: [{ title: "A", leaves: 0 }] }, { mode: "other" }]) {
    assert.throws(() => cleanSplit(bad), code("invalid_input"), JSON.stringify(bad));
  }
  const many = Array.from({ length: 501 }, (_, i) => `2027-${String((i % 12) + 1).padStart(2, "0")}-01`);
  await assert.rejects(assignTemplate(db, { templateId, targetIds, startDate: "2026-12-21", endDate: "2027-01-15", holidays: many }), code("invalid_input"));
});
