import assert from "node:assert/strict";
import { after, test } from "node:test";
import { AppError } from "./errors";
import { toggleItem } from "./runs";
import { DEFAULT_EXPIRY_DAYS, createShareLink, hashToken, publicView, revokeShareLink } from "./share";
import { assignTemplate, createTargets, createTemplate } from "./templates";
import { setNote, timeline } from "./runs";
import { tempDb } from "./testdb";

const t = tempDb();
const db = t.db;
after(() => t.cleanup());
const code = (c: string) => (e: unknown) => e instanceof AppError && e.code === c;

// 링크에 절대 나오면 안 되는 문자열들(센티넬). 응답 어디에도 없어야 한다.
const SECRET_NOTE = "SENTINEL-INTERNAL-NOTE-7Q2";
const OTHER_TARGET = "SENTINEL-OTHER-TARGET-9K4";
const TEMPLATE_NAME = "SENTINEL-TEMPLATE-NAME-3M8";
const OUTLINE_SECRET = "SENTINEL-OUTLINE-TEXT-5P1";
const OUTLINE = `1. Kickoff\n1.1 Requirements\n1.2 Configuration ${OUTLINE_SECRET}\n2. Review\n2.1 Training\n2.2 Go-live`;

async function setup() {
  const tpl = await createTemplate(db, { name: TEMPLATE_NAME, outlineText: OUTLINE, split: { mode: "level", level: 2 } });
  const targets = await createTargets(db, ["Acme Corp", OTHER_TARGET]);
  await assignTemplate(db, { templateId: tpl.id, targetIds: targets.created.map((x) => x.id), startDate: "2026-12-21", endDate: "2027-01-15" });
  const runs = await timeline(db);
  return { acme: runs.find((r) => r.targetName === "Acme Corp")!, other: runs.find((r) => r.targetName === OTHER_TARGET)! };
}

test("a link shows progress, the next due item and completed items — and nothing else", async () => {
  const { acme, other } = await setup();
  await setNote(db, { runId: acme.runId, note: SECRET_NOTE });
  await toggleItem(db, { runId: acme.runId, unitId: "u1", done: true });
  await toggleItem(db, { runId: other.runId, unitId: "u1", done: true });
  await toggleItem(db, { runId: other.runId, unitId: "u2", done: true });

  const link = await createShareLink(db, { runId: acme.runId, label: "for the customer" });
  const view = await publicView(db, link.token);
  assert.ok(view);
  const { gantt, ...summary } = view;
  assert.deepEqual(summary, {
    targetName: "Acme Corp",
    percent: 25,
    doneCount: 1,
    totalCount: 4,
    nextDue: { title: "Configuration " + OUTLINE_SECRET, dueDate: "2027-01-01" },
    completed: ["Requirements"],
  });

  assert.equal(gantt!.showBaseline, false);
  assert.deepEqual(Object.keys(gantt!.rows[0]!).sort(), ["baselineDue", "baselineStart", "depth", "dueDate", "id", "kind", "progress", "startDate", "title"]);
  assert.ok(gantt!.rows.every((r) => r.baselineStart === "" && r.baselineDue === ""), "baseline is not sent unless the link asks for it");
  const withBaseline = await createShareLink(db, { runId: acme.runId, showBaseline: true });
  assert.equal((await publicView(db, withBaseline.token))!.gantt!.rows[1]!.baselineDue, "2026-12-25");
  await db.shareLink.update({ where: { id: withBaseline.id }, data: { showGantt: false } }); // 업그레이드 전에 만든 링크
  assert.equal((await publicView(db, withBaseline.token))!.gantt, null);

  const text = JSON.stringify(view);
  for (const secret of [SECRET_NOTE, OTHER_TARGET, TEMPLATE_NAME, "for the customer", acme.runId, other.runId, "internalNote", "weight", "locked"]) {
    assert.ok(!text.includes(secret), `leaked: ${secret}`);
  }
});

test("the token exists in plaintext nowhere in the database", async () => {
  const { acme } = (await timeline(db)).reduce((acc, r) => (r.targetName === "Acme Corp" ? { acme: r } : acc), {} as { acme: Awaited<ReturnType<typeof timeline>>[number] });
  const link = await createShareLink(db, { runId: acme.runId });
  assert.equal(link.token.length, 43, "256 random bits as base64url");
  const everything = JSON.stringify({
    links: await db.shareLink.findMany(),
    runs: await db.run.findMany(),
    items: await db.runItem.findMany(),
  });
  assert.ok(!everything.includes(link.token));
  assert.ok(everything.includes(hashToken(link.token)));
});

test("unknown, malformed, revoked and expired links are all the same null", async () => {
  const acme = (await timeline(db)).find((r) => r.targetName === "Acme Corp")!;
  const day0 = new Date("2026-12-18T00:00:00Z");
  const good = await createShareLink(db, { runId: acme.runId, expiresInDays: 10 }, day0);
  const revoked = await createShareLink(db, { runId: acme.runId }, day0);
  await revokeShareLink(db, revoked.id, day0);

  assert.ok(await publicView(db, good.token, new Date("2026-12-27T23:59:59Z")));
  assert.equal(await publicView(db, good.token, new Date("2026-12-28T00:00:00Z")), null, "expired exactly at the boundary");
  assert.equal(await publicView(db, revoked.token, day0), null);
  assert.equal(await publicView(db, "A".repeat(43), day0), null);
  assert.equal(await publicView(db, "short", day0), null);
  assert.equal(await publicView(db, "../../etc/passwd", day0), null);
  assert.equal(await publicView(db, "", day0), null);
  assert.equal(await publicView(db, good.token + "x", day0), null);
});

test("revoking is immediate, idempotent, and does not touch other links", async () => {
  const acme = (await timeline(db)).find((r) => r.targetName === "Acme Corp")!;
  const a = await createShareLink(db, { runId: acme.runId });
  const b = await createShareLink(db, { runId: acme.runId });
  assert.ok(await publicView(db, a.token));
  await revokeShareLink(db, a.id, new Date("2026-12-18T01:00:00Z"));
  await revokeShareLink(db, a.id, new Date("2026-12-19T01:00:00Z"));
  assert.equal((await db.shareLink.findUnique({ where: { id: a.id } }))!.revokedAt!.toISOString(), "2026-12-18T01:00:00.000Z", "first revoke time is kept");
  assert.equal(await publicView(db, a.token), null);
  assert.ok(await publicView(db, b.token));
  await assert.rejects(revokeShareLink(db, "nope"), code("not_found"));
});

test("only successful views are counted; creation input is validated", async () => {
  const acme = (await timeline(db)).find((r) => r.targetName === "Acme Corp")!;
  const l = await createShareLink(db, { runId: acme.runId });
  await publicView(db, l.token);
  await publicView(db, l.token);
  await publicView(db, l.token + "x");
  const row = await db.shareLink.findUnique({ where: { id: l.id } });
  assert.equal(row!.viewCount, 2);
  assert.ok(row!.lastViewedAt);

  await assert.rejects(createShareLink(db, { runId: acme.runId, expiresInDays: 0 }), code("invalid_input"));
  await assert.rejects(createShareLink(db, { runId: acme.runId, expiresInDays: 366 }), code("invalid_input"));
  await assert.rejects(createShareLink(db, { runId: acme.runId, expiresInDays: 1.5 }), code("invalid_input"));
  await assert.rejects(createShareLink(db, { runId: acme.runId, label: "x".repeat(81) }), code("invalid_input"));
  await assert.rejects(createShareLink(db, { runId: "nope" }), code("not_found"));
  const def = await createShareLink(db, { runId: acme.runId }, new Date("2026-12-18T00:00:00Z"));
  assert.equal(def.expiresAt.toISOString(), new Date(Date.UTC(2026, 11, 18) + DEFAULT_EXPIRY_DAYS * 86_400_000).toISOString());
});

test("a finished plan has no next due item; a link follows later changes without a new token", async () => {
  const acme = (await timeline(db)).find((r) => r.targetName === "Acme Corp")!;
  const l = await createShareLink(db, { runId: acme.runId });
  for (const unitId of ["u1", "u2", "u3", "u4"]) await toggleItem(db, { runId: acme.runId, unitId, done: true });
  const done = await publicView(db, l.token);
  assert.equal(done?.nextDue, null);
  assert.equal(done?.percent, 100);
  await toggleItem(db, { runId: acme.runId, unitId: "u4", done: false });
  assert.equal((await publicView(db, l.token))?.nextDue?.title, "Go-live");
});

test("deleting a target removes its runs and links", async () => {
  const acme = (await timeline(db)).find((r) => r.targetName === "Acme Corp")!;
  const l = await createShareLink(db, { runId: acme.runId });
  const targetId = (await db.run.findUnique({ where: { id: acme.runId } }))!.targetId;
  await db.target.delete({ where: { id: targetId } });
  assert.equal(await publicView(db, l.token), null);
  assert.equal(await db.shareLink.count({ where: { runId: acme.runId } }), 0);
});
