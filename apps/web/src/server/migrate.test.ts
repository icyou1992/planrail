import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";

const webDir = resolve(import.meta.dirname, "../..");

test("upgrading a database from the previous version keeps schedules and links", async () => {
  const dir = mkdtempSync(join(tmpdir(), "planrail-migrate-"));
  const url = `file:${join(dir, "old.db")}`;
  const deploy = (schemaDir: string) =>
    execFileSync("npx", ["prisma", "migrate", "deploy", "--schema", join(schemaDir, "schema.prisma")], { cwd: webDir, env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  // 간트 마이그레이션만 뺀 사본으로 옛 DB 를 만든다.
  const old = join(dir, "prisma");
  mkdirSync(join(old, "migrations"), { recursive: true });
  cpSync(join(webDir, "prisma/schema.prisma"), join(old, "schema.prisma"));
  cpSync(join(webDir, "prisma/migrations"), join(old, "migrations"), { recursive: true, filter: (src) => !src.includes("20261220000000_gantt") });
  deploy(old);

  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const run = (sql: string) => db.$executeRawUnsafe(sql);
    await run(`INSERT INTO "Template" ("id","name","outlineText","nodesJson","splitJson","workDays") VALUES ('t','T','x','[]','{}','1,2,3,4,5')`);
    await run(`INSERT INTO "Target" ("id","name") VALUES ('a','Acme')`);
    await run(`INSERT INTO "Run" ("id","templateId","targetId","startDate","endDate","workDays") VALUES ('r','t','a','2026-12-21','2027-01-15','1,2,3,4,5')`);
    // u1→u2 떨어짐, u2→u3 같은 날, u3→u4 겹침(잇지 않는다)
    const items = [["u1", "2026-12-21", "2026-12-25", 1], ["u2", "2026-12-28", "2026-12-30", 0], ["u3", "2026-12-30", "2027-01-08", 0], ["u4", "2027-01-04", "2027-01-15", 0]] as const;
    for (const [i, [u, s, d, done]] of items.entries()) {
      await run(`INSERT INTO "RunItem" ("id","runId","seq","unitId","title","weight","startDate","dueDate","done") VALUES ('${u}','r',${i},'${u}','${u}',1,'${s}','${d}',${done})`);
    }
    await run(`INSERT INTO "ShareLink" ("id","runId","tokenHash") VALUES ('l','r','h')`);

    deploy(join(webDir, "prisma"));

    const rows = await db.runItem.findMany({ orderBy: { seq: "asc" } });
    assert.deepEqual(rows.map((r) => [r.unitId, r.startDate, r.dueDate, r.baselineStart, r.baselineDue, r.progress, r.kind]), items.map(([u, s, d, done]) => [u, s, d, s, d, done ? 100 : 0, "task"]));
    const links = await db.dependency.findMany({ orderBy: { fromUnitId: "asc" } });
    assert.deepEqual(links.map((l) => [l.fromUnitId, l.toUnitId, l.lag]), [["u1", "u2", 0], ["u2", "u3", -1]]);
    const share = await db.shareLink.findUniqueOrThrow({ where: { id: "l" } });
    assert.equal(share.showGantt, false, "links sent before the upgrade do not start showing more");
  } finally {
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  }
});
