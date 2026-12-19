import assert from "node:assert/strict";
import { after, test } from "node:test";
import { AppError } from "./errors";
import { addItem, deleteItem, deleteRun, getRun, moveItem, resizeItem, restoreDates, setNote, timeline, toggleItem, updateItem, updateRun } from "./runs";
import { createShareLink, publicView } from "./share";
import { assignTemplate, createTargets, createTemplate, deleteTarget, deleteTemplate, renameTarget, updateTemplate } from "./templates";
import { tempDb } from "./testdb";

const t = tempDb();
const db = t.db;
after(() => t.cleanup());
const code = (c: string) => (e: unknown) => e instanceof AppError && e.code === c;
const OUTLINE = "1. A\n2. B\n3. C\n4. D";
const split = { mode: "level", level: 1 } as const;

let n = 0;
/** 4단계(각 1주), 2026-12-21(월)~2027-01-15(금) 일정 하나를 새로 만든다. */
async function fresh() {
  n += 1;
  const tpl = await createTemplate(db, { name: `T${n}`, outlineText: OUTLINE, split });
  const { created } = await createTargets(db, [`P${n}`]);
  const res = await assignTemplate(db, { templateId: tpl.id, targetIds: [created[0]!.id], startDate: "2026-12-21", endDate: "2027-01-15" });
  return { templateId: tpl.id, targetId: created[0]!.id, runId: res.created[0]! };
}
const dates = async (runId: string) => (await getRun(db, runId)).items.map((i) => `${i.title}:${i.startDate}~${i.dueDate}`);

test("dragging onto a weekend goes to the previous working day when moving back, the next when moving forward", async () => {
  const { runId } = await fresh();
  const back = await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-27" }); // 월요일 막대를 일요일로
  assert.equal(back.workdays, -1);
  assert.equal((await dates(runId))[1], "B:2026-12-25~2026-12-31");
  const fwd = await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-26" }); // 금 → 토
  assert.equal(fwd.workdays, 1);
});

test("single mode moves one bar; the default moves the later ones too; undo restores exactly", async () => {
  const { runId } = await fresh();
  const before = await dates(runId);
  const single = await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-29", mode: "single" });
  assert.deepEqual((await dates(runId)).map((d, i) => d === before[i]), [true, false, true, true]);
  await restoreDates(db, { runId, items: single.previous });
  assert.deepEqual(await dates(runId), before);
  const all = await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-29" });
  assert.deepEqual((await dates(runId)).map((d, i) => d === before[i]), [true, false, false, false]);
  await restoreDates(db, { runId, items: all.previous });
  assert.deepEqual(await dates(runId), before);
  await assert.rejects(restoreDates(db, { runId, items: [] }), code("invalid_input"));
  await assert.rejects(restoreDates(db, { runId, items: [{ unitId: "zz", startDate: "2026-12-21", dueDate: "2026-12-22" }] }), code("not_found"));
  await assert.rejects(restoreDates(db, { runId, items: [{ unitId: "u1", startDate: "2026-12-22", dueDate: "2026-12-21" }] }), code("invalid_input"));
});

test("resizing changes the due date, never before the start, optionally pushing later work", async () => {
  const { runId } = await fresh();
  await resizeItem(db, { runId, unitId: "u1", newDueDate: "2026-12-29", shiftFollowing: false });
  assert.deepEqual((await dates(runId)).slice(0, 2), ["A:2026-12-21~2026-12-29", "B:2026-12-28~2027-01-01"]);
  const pushed = await resizeItem(db, { runId, unitId: "u1", newDueDate: "2026-12-30", shiftFollowing: true });
  assert.equal((await dates(runId))[1], "B:2026-12-29~2027-01-04");
  assert.deepEqual(pushed.overflow, ["u4"]);
  await resizeItem(db, { runId, unitId: "u1", newDueDate: "2026-12-01" });
  assert.equal((await dates(runId))[0], "A:2026-12-21~2026-12-21");
});

test("items can be edited, locked, added in the middle and deleted; done and locked bars refuse to drag", async () => {
  const { runId } = await fresh();
  await updateItem(db, { runId, unitId: "u2", title: "  B  fixed ", startDate: "2026-12-28", dueDate: "2026-12-30", locked: true });
  assert.equal((await dates(runId))[1], "B fixed:2026-12-28~2026-12-30");
  await assert.rejects(moveItem(db, { runId, unitId: "u2", newStartDate: "2027-01-04" }), code("conflict"));
  await assert.rejects(resizeItem(db, { runId, unitId: "u2", newDueDate: "2027-01-04" }), code("conflict"));
  const added = await addItem(db, { runId, afterUnitId: "u2", title: "Extra", startDate: "2026-12-31", dueDate: "2026-12-31" });
  assert.deepEqual((await getRun(db, runId)).items.map((i) => i.title), ["A", "B fixed", "Extra", "C", "D"]);
  await addItem(db, { runId, title: "Last", startDate: "2027-01-15", dueDate: "2027-01-15" });
  assert.equal((await getRun(db, runId)).items.at(-1)!.title, "Last");
  await deleteItem(db, { runId, unitId: added });
  assert.equal((await getRun(db, runId)).items.length, 5);
  await assert.rejects(updateItem(db, { runId, unitId: "u1", title: " ", startDate: "2026-12-21", dueDate: "2026-12-22", locked: false }), code("invalid_input"));
  await assert.rejects(updateItem(db, { runId, unitId: "u1", title: "x", startDate: "2026-12-23", dueDate: "2026-12-22", locked: false }), code("invalid_input"));
  await assert.rejects(addItem(db, { runId, title: "x", startDate: "bad", dueDate: "bad" }), code("invalid_input"));
  await assert.rejects(deleteItem(db, { runId, unitId: "zz" }), code("not_found"));
});

test("changing the schedule redistributes open work and leaves done and locked dates alone", async () => {
  const { runId } = await fresh();
  await toggleItem(db, { runId, unitId: "u1", done: true });
  await updateItem(db, { runId, unitId: "u4", title: "D", startDate: "2027-01-11", dueDate: "2027-01-15", locked: true });
  await updateRun(db, { runId, startDate: "2026-12-21", endDate: "2027-01-29", holidays: [], workDays: [1, 2, 3, 4, 5] });
  const after = await dates(runId);
  assert.equal(after[0], "A:2026-12-21~2026-12-25", "done stays");
  assert.equal(after[3], "D:2027-01-11~2027-01-15", "locked stays");
  assert.ok(after[1]!.startsWith("B:2026-12-28"), "open work starts where it was");
  assert.ok(after[2]!.endsWith("~2027-01-29"), "and spreads to the new finish date");
  await updateRun(db, { runId, startDate: "2027-02-01", endDate: "2027-02-12", holidays: [], workDays: [1, 2, 3, 4, 5] });
  assert.equal((await dates(runId))[1], "B:2027-02-01~2027-02-05");
  await assert.rejects(updateRun(db, { runId, startDate: "2027-02-10", endDate: "2027-02-01", holidays: [], workDays: [1] }), code("invalid_input"));
  await assert.rejects(updateRun(db, { runId, startDate: "2027-02-06", endDate: "2027-02-07", holidays: [], workDays: [1] }), code("invalid_input"));
  assert.equal((await getRun(db, runId)).endDate, "2027-02-12", "a refused change writes nothing");
});

test("templates and projects can be edited and deleted; deleting closes their share links", async () => {
  const a = await fresh();
  const b = await fresh();
  await updateTemplate(db, { id: a.templateId, name: "Renamed", outlineText: "1. X\n2. Y", split });
  assert.equal((await timeline(db)).find((r) => r.runId === a.runId)!.items.length, 4, "existing schedules are copies and do not change");
  await assert.rejects(updateTemplate(db, { id: "nope", name: "x", outlineText: OUTLINE, split }), code("not_found"));
  const names = (await db.target.findMany()).map((x) => x.name);
  await assert.rejects(renameTarget(db, { id: a.targetId, name: names.find((x) => x === `P${n}`)!.toLowerCase() }), code("conflict"));
  await renameTarget(db, { id: a.targetId, name: "Acme (fixed)" });

  const linkA = await createShareLink(db, { runId: a.runId });
  const linkB = await createShareLink(db, { runId: b.runId });
  assert.equal((await publicView(db, linkA.token))!.targetName, "Acme (fixed)");
  await deleteTemplate(db, a.templateId);
  assert.equal(await publicView(db, linkA.token), null);
  await deleteTarget(db, b.targetId);
  assert.equal(await publicView(db, linkB.token), null);
  await assert.rejects(deleteTarget(db, b.targetId), code("not_found"));
  await assert.rejects(deleteTemplate(db, a.templateId), code("not_found"));
});

test("the same template can be applied again only when asked, and a single schedule can be deleted", async () => {
  const a = await fresh();
  const args = { templateId: a.templateId, targetIds: [a.targetId], startDate: "2027-03-01", endDate: "2027-03-26" };
  assert.equal((await assignTemplate(db, args)).created.length, 0);
  const again = await assignTemplate(db, { ...args, again: true, workDays: [0, 6] });
  assert.equal(again.created.length, 1);
  assert.equal((await getRun(db, again.created[0]!)).items[0]!.startDate, "2027-03-06", "weekend-only working days");
  await setNote(db, { runId: a.runId, note: "x" });
  await deleteRun(db, a.runId);
  await assert.rejects(getRun(db, a.runId), code("not_found"));
  await assert.rejects(deleteRun(db, a.runId), code("not_found"));
});

test("moving a bar never stretches an earlier one that overlaps it", async () => {
  const { runId } = await fresh();
  await updateItem(db, { runId, unitId: "u1", title: "A", startDate: "2026-12-21", dueDate: "2026-12-28", locked: false });
  await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-30" });
  assert.equal((await dates(runId))[0], "A:2026-12-21~2026-12-28");
  assert.equal((await dates(runId))[1], "B:2026-12-30~2027-01-05");
});

test("changing only the finish date works even when the first open item sits past it", async () => {
  const { runId } = await fresh();
  await updateItem(db, { runId, unitId: "u1", title: "A", startDate: "2027-01-02", dueDate: "2027-01-04", locked: false });
  await updateRun(db, { runId, startDate: "2026-12-21", endDate: "2027-01-03", holidays: [], workDays: [1, 2, 3, 4, 5] });
  assert.ok((await dates(runId))[0]!.startsWith("A:2026-12-21"));
});

test("resizing with later items reports crossing a locked date", async () => {
  const { runId } = await fresh();
  await updateItem(db, { runId, unitId: "u3", title: "C", startDate: "2027-01-04", dueDate: "2027-01-08", locked: true });
  const res = await resizeItem(db, { runId, unitId: "u1", newDueDate: "2027-01-06", shiftFollowing: true });
  assert.ok(res.conflicts.some((c) => c.lockedId === "u3" && c.itemId === "u2"), JSON.stringify(res.conflicts));
});
