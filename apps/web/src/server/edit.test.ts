import assert from "node:assert/strict";
import { after, test } from "node:test";
import { AppError } from "./errors";
import { addItem, deleteItem, deleteRun, getRun, linkItems, moveItem, rebaseline, resizeItem, restoreDates, setNote, timeline, toggleItem, unlinkItems, updateItem, updateRun } from "./runs";
import { buildTree } from "../lib/tree";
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

const edit = (runId: string, unitId: string, over: Partial<{ title: string; startDate: string; dueDate: string; locked: boolean; progress: number }>) =>
  getRun(db, runId).then((r) => {
    const i = r.items.find((x) => x.unitId === unitId)!;
    return updateItem(db, { runId, unitId, title: i.title, startDate: i.startDate, dueDate: i.dueDate, locked: i.locked, progress: i.progress, ...over });
  });
const linksOf = async (runId: string) => (await db.dependency.findMany({ where: { runId } })).map((d) => `${d.fromUnitId}>${d.toUnitId}:${d.lag}`).sort();

test("applying a template chains the work packages; sharing a day uses lag -1", async () => {
  const { runId } = await fresh();
  assert.deepEqual(await linksOf(runId), ["u1>u2:0", "u2>u3:0", "u3>u4:0"]);
  const tpl = await createTemplate(db, { name: "packed", outlineText: OUTLINE, split });
  const { created } = await createTargets(db, ["Packed"]);
  const res = await assignTemplate(db, { templateId: tpl.id, targetIds: [created[0]!.id], startDate: "2026-12-21", endDate: "2026-12-22" });
  assert.deepEqual(await linksOf(res.created[0]!), ["u1>u2:-1", "u2>u3:0", "u3>u4:-1"]);
});

test("lower levels become phases whose dates and progress come from their work packages", async () => {
  const tpl = await createTemplate(db, { name: "tree", outlineText: "1. Plan\n1.1 Ask\n1.2 Agree\n2. Build\n2.1 Make\n2.2 Ship", split: { mode: "level", level: 2 } });
  const { created } = await createTargets(db, ["Tree"]);
  const runId = (await assignTemplate(db, { templateId: tpl.id, targetIds: [created[0]!.id], startDate: "2026-12-21", endDate: "2027-01-15" })).created[0]!;
  const view = async () => buildTree((await timeline(db)).find((r) => r.runId === runId)!.items).map((n) => `${"-".repeat(n.depth)}${n.title} ${n.startDate}~${n.dueDate} ${n.progress}`);
  assert.deepEqual(await view(), [
    "Plan 2026-12-21~2027-01-01 0", "-Ask 2026-12-21~2026-12-25 0", "-Agree 2026-12-28~2027-01-01 0",
    "Build 2027-01-04~2027-01-15 0", "-Make 2027-01-04~2027-01-08 0", "-Ship 2027-01-11~2027-01-15 0",
  ]);
  await toggleItem(db, { runId, unitId: "u1", done: true });
  assert.equal((await view())[0], "Plan 2026-12-21~2027-01-01 50");
  // 단계를 끌면 그 아래의 끝나지 않은 작업만 함께 움직이고, 뒤 단계는 연결을 따라 밀린다
  await moveItem(db, { runId, unitId: "p1", newStartDate: "2026-12-22" }); // 단계 시작(12-21)에서 한 근무일
  assert.deepEqual((await view()).slice(1, 6), [
    "-Ask 2026-12-21~2026-12-25 100", "-Agree 2026-12-29~2027-01-04 0",
    "Build 2027-01-05~2027-01-18 0", "-Make 2027-01-05~2027-01-11 0", "-Ship 2027-01-12~2027-01-18 0",
  ]);
  // 프로젝트 전체를 앞당길 수도 있다
  await moveItem(db, { runId, newStartDate: "2026-12-18" }); // 프로젝트 시작에서 한 근무일 앞
  assert.equal((await view())[2], "-Agree 2026-12-28~2027-01-01 0");
  // 단계를 지우면 그 아래와 걸린 연결까지 지운다. 다른 단계는 비어도 남는다
  await deleteItem(db, { runId, unitId: "p2" });
  assert.equal((await view()).length, 3);
  assert.deepEqual(await linksOf(runId), ["u1>u2:0"]);
  await deleteItem(db, { runId, unitId: "u1" });
  await deleteItem(db, { runId, unitId: "u2" });
  assert.deepEqual((await view()).length, 1, "an emptied phase stays");
});

test("moving a work package pushes its successors only forward; undo restores exactly", async () => {
  const { runId } = await fresh();
  const before = await dates(runId);
  const later = await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-30" });
  assert.deepEqual((await dates(runId)).map((d, i) => d === before[i]), [true, false, false, false]);
  await restoreDates(db, { runId, items: later.previous });
  assert.deepEqual(await dates(runId), before);
  const earlier = await moveItem(db, { runId, unitId: "u3", newStartDate: "2026-12-30" });
  assert.deepEqual((await dates(runId)).map((d, i) => d === before[i]), [true, true, false, true], "nothing is pulled");
  assert.deepEqual(earlier.conflicts, [{ from: "u2", to: "u3" }], "starting before the predecessor ends is reported");
  await assert.rejects(restoreDates(db, { runId, items: [] }), code("invalid_input"));
  await assert.rejects(restoreDates(db, { runId, items: [{ unitId: "zz", startDate: "2026-12-21", dueDate: "2026-12-22" }] }), code("not_found"));
});

test("dragging onto a weekend goes to the previous working day when moving back", async () => {
  const { runId } = await fresh();
  await moveItem(db, { runId, unitId: "u2", newStartDate: "2026-12-27" });
  assert.equal((await dates(runId))[1], "B:2026-12-25~2026-12-31");
});

test("resizing moves successors, never shrinks before the start, and locked items are reported", async () => {
  const { runId } = await fresh();
  await edit(runId, "u3", { locked: true });
  const res = await resizeItem(db, { runId, unitId: "u1", newDueDate: "2027-01-05" });
  assert.equal((await dates(runId))[1], "B:2027-01-06~2027-01-12");
  assert.equal((await dates(runId))[2], "C:2027-01-04~2027-01-08");
  assert.deepEqual(res.conflicts, [{ from: "u2", to: "u3" }]);
  await resizeItem(db, { runId, unitId: "u1", newDueDate: "2026-12-01" });
  assert.equal((await dates(runId))[0], "A:2026-12-21~2026-12-21");
  await assert.rejects(resizeItem(db, { runId, unitId: "u3", newDueDate: "2027-01-12" }), code("conflict"));
  await assert.rejects(moveItem(db, { runId, unitId: "u3", newStartDate: "2027-01-12" }), code("conflict"));
});

test("links can be added and removed; cycles and phases are refused", async () => {
  const { runId } = await fresh();
  await unlinkItems(db, { runId, from: "u1", to: "u2" });
  await assert.rejects(unlinkItems(db, { runId, from: "u1", to: "u2" }), code("not_found"));
  await assert.rejects(linkItems(db, { runId, from: "u4", to: "u2" }), code("conflict"));
  await assert.rejects(linkItems(db, { runId, from: "u1", to: "u1" }), code("conflict"));
  await assert.rejects(linkItems(db, { runId, from: "u1", to: "zz" }), code("not_found"));
  await assert.rejects(linkItems(db, { runId, from: "u1", to: "u2", lag: -5 }), code("invalid_input"));
  const res = await linkItems(db, { runId, from: "u1", to: "u2", lag: 2 });
  assert.equal(res.moved, true);
  assert.equal((await dates(runId))[1], "B:2026-12-30~2027-01-05");
  const phase = await addItem(db, { runId, kind: "phase", title: "P", startDate: "2027-01-18", dueDate: "2027-01-18" });
  await assert.rejects(linkItems(db, { runId, from: "u1", to: phase }), code("invalid_input"));
});

test("items can be edited, added as milestones or into phases, and deleted", async () => {
  const { runId } = await fresh();
  await edit(runId, "u2", { title: "  B  fixed ", dueDate: "2026-12-30", locked: true });
  assert.equal((await dates(runId))[1], "B fixed:2026-12-28~2026-12-30");
  await edit(runId, "u1", { progress: 40 });
  assert.equal((await timeline(db)).find((r) => r.runId === runId)!.percent, 10);
  await edit(runId, "u1", { progress: 100 });
  assert.equal((await getRun(db, runId)).items[0]!.done, true);
  await assert.rejects(edit(runId, "u1", { progress: 101 }), code("invalid_input"));
  await assert.rejects(edit(runId, "u1", { title: " " }), code("invalid_input"));
  await assert.rejects(edit(runId, "u1", { startDate: "2026-12-23", dueDate: "2026-12-22" }), code("invalid_input"));

  const m = await addItem(db, { runId, kind: "milestone", afterUnitId: "u2", title: "Sign-off", startDate: "2026-12-31", dueDate: "2027-02-01" });
  const items = (await getRun(db, runId)).items;
  assert.deepEqual(items.map((i) => i.title), ["A", "B fixed", "Sign-off", "C", "D"]);
  assert.equal(items[2]!.dueDate, "2026-12-31", "a milestone is a single day");
  await assert.rejects(resizeItem(db, { runId, unitId: m, newDueDate: "2027-01-05" }), code("invalid_input"));

  const phase = await addItem(db, { runId, kind: "phase", title: "Wrap up", startDate: "2027-01-18", dueDate: "2027-01-18" });
  const inside = await addItem(db, { runId, parentId: phase, title: "Retro", startDate: "2027-01-18", dueDate: "2027-01-19" });
  const sub = await addItem(db, { runId, kind: "phase", parentId: phase, title: "Sub", startDate: "2027-01-18", dueDate: "2027-01-18" });
  await addItem(db, { runId, parentId: sub, title: "Deep", startDate: "2027-01-20", dueDate: "2027-01-20" });
  await assert.rejects(addItem(db, { runId, kind: "phase", parentId: sub, title: "Too deep", startDate: "2027-01-20", dueDate: "2027-01-20" }), code("invalid_input"));
  await assert.rejects(addItem(db, { runId, parentId: inside, title: "x", startDate: "2027-01-20", dueDate: "2027-01-20" }), code("invalid_input"));
  await assert.rejects(addItem(db, { runId, title: "x", startDate: "bad", dueDate: "bad" }), code("invalid_input"));
  await assert.rejects(deleteItem(db, { runId, unitId: "zz" }), code("not_found"));
});

test("the baseline is what was planned until it is set again", async () => {
  const { runId } = await fresh();
  await moveItem(db, { runId, unitId: "u1", newStartDate: "2026-12-23" });
  assert.equal((await getRun(db, runId)).items[0]!.baselineStart, "2026-12-21");
  await rebaseline(db, runId);
  assert.equal((await getRun(db, runId)).items[0]!.baselineStart, "2026-12-23");
});

test("changing the schedule redistributes open work and leaves done and locked dates alone", async () => {
  const { runId } = await fresh();
  await toggleItem(db, { runId, unitId: "u1", done: true });
  await edit(runId, "u4", { locked: true });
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

test("changing only the finish date works even when the first open item sits past it", async () => {
  const { runId } = await fresh();
  await edit(runId, "u1", { startDate: "2027-01-02", dueDate: "2027-01-04" });
  await updateRun(db, { runId, startDate: "2026-12-21", endDate: "2027-01-03", holidays: [], workDays: [1, 2, 3, 4, 5] });
  assert.ok((await dates(runId))[0]!.startsWith("A:2026-12-21"));
});

test("redistributing never rewrites a gap the user chose", async () => {
  const { runId } = await fresh();
  await linkItems(db, { runId, from: "u1", to: "u2", lag: 5 });
  await updateRun(db, { runId, startDate: "2026-12-21", endDate: "2026-12-22", holidays: [], workDays: [1, 2, 3, 4, 5] });
  assert.ok((await linksOf(runId)).includes("u1>u2:5"), (await linksOf(runId)).join());
});

test("redistributing still honours links, and reports what it cannot", async () => {
  const { runId } = await fresh();
  await linkItems(db, { runId, from: "u1", to: "u2", lag: 5 });
  const args = { runId, startDate: "2026-12-21", endDate: "2027-01-08", holidays: [], workDays: [1, 2, 3, 4, 5] };
  const res = await updateRun(db, args);
  const open = (await getRun(db, runId)).items;
  assert.ok(open[1]!.startDate >= "2026-12-31", `gap of 5 working days after A: ${open[1]!.startDate}`);
  assert.ok(res.overflow.length > 0, "running past the finish date is reported");
  await edit(runId, "u4", { startDate: "2026-12-21", dueDate: "2026-12-21", locked: true });
  const again = await updateRun(db, { ...args, endDate: "2027-01-15" });
  assert.ok(again.conflicts.some((c) => c.to === "u4"), JSON.stringify(again));
});

test("a work package that starts on a day off can still be moved to the next working day", async () => {
  const { runId } = await fresh();
  await edit(runId, "u1", { startDate: "2026-12-19", dueDate: "2026-12-22" });
  const res = await moveItem(db, { runId, unitId: "u1", newStartDate: "2026-12-21" });
  assert.equal(res.moved, true);
  assert.ok((await dates(runId))[0]!.startsWith("A:2026-12-21"));
});
