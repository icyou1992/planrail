import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { LoginLimiter, SESSION_DAYS, createFirstAdmin, hashPassword, login, logout, needsSetup, sessionUser, verifyPassword } from "./auth";
import { AppError } from "./errors";
import { tempDb } from "./testdb";

const t = tempDb();
const db = t.db;
after(() => t.cleanup());
const PASSWORD = "correct horse battery";

test("password hashes are salted, never contain the password, and verify only the right one", () => {
  const a = hashPassword(PASSWORD);
  const b = hashPassword(PASSWORD);
  assert.notEqual(a, b);
  assert.ok(!a.includes(PASSWORD));
  assert.ok(verifyPassword(PASSWORD, a));
  assert.ok(!verifyPassword("wrong password!!", a));
  assert.ok(!verifyPassword(PASSWORD, "garbage"));
  assert.ok(!verifyPassword(PASSWORD, ""));
});

test("first-run setup works once and then closes for good", async () => {
  assert.equal(await needsSetup(db), true);
  await assert.rejects(createFirstAdmin(db, { email: "not-an-email", password: PASSWORD }), (e) => e instanceof AppError && e.code === "invalid_input");
  await assert.rejects(createFirstAdmin(db, { email: "a@example.com", password: "short" }), (e) => e instanceof AppError && e.code === "invalid_input");
  await createFirstAdmin(db, { email: "  Admin@Example.com ", password: PASSWORD });
  assert.equal(await needsSetup(db), false);
  await assert.rejects(createFirstAdmin(db, { email: "second@example.com", password: PASSWORD }), (e) => e instanceof AppError && e.code === "setup_closed");
  assert.equal(await db.user.count(), 1);
});

test("two simultaneous setup requests create exactly one admin", async () => {
  const other = tempDb();
  try {
    const results = await Promise.allSettled([
      createFirstAdmin(other.db, { email: "a@example.com", password: PASSWORD }),
      createFirstAdmin(other.db, { email: "b@example.com", password: PASSWORD }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await other.db.user.count(), 1);
  } finally {
    await other.cleanup();
  }
});

test("login stores only a hash of the session token; wrong credentials give one generic answer", async () => {
  const limiter = new LoginLimiter();
  const bad = await login(db, { email: "admin@example.com", password: "nope nope nope" }, limiter);
  const unknown = await login(db, { email: "ghost@example.com", password: PASSWORD }, limiter);
  assert.deepEqual(bad, { ok: false, reason: "invalid" });
  assert.deepEqual(unknown, { ok: false, reason: "invalid" });

  const ok = await login(db, { email: "ADMIN@example.com", password: PASSWORD }, limiter);
  assert.ok(ok.ok);
  if (!ok.ok) return;
  const rows = await db.session.findMany();
  assert.equal(rows.length, 1);
  assert.ok(rows.every((r) => r.id !== ok.token && !r.id.includes(ok.token)), "token must not be stored in plaintext");
  assert.equal((await sessionUser(db, ok.token))?.email, "admin@example.com");
  assert.equal(await sessionUser(db, ok.token + "x"), null);
  assert.equal(await sessionUser(db, undefined), null);

  await logout(db, ok.token);
  assert.equal(await sessionUser(db, ok.token), null);
});

test("sessions expire after the configured days", async () => {
  const limiter = new LoginLimiter();
  const start = new Date("2026-12-18T00:00:00Z");
  const ok = await login(db, { email: "admin@example.com", password: PASSWORD }, limiter, start);
  assert.ok(ok.ok);
  if (!ok.ok) return;
  const justBefore = new Date(start.getTime() + SESSION_DAYS * 86_400_000 - 1000);
  const after = new Date(start.getTime() + SESSION_DAYS * 86_400_000 + 1000);
  assert.ok(await sessionUser(db, ok.token, justBefore));
  assert.equal(await sessionUser(db, ok.token, after), null);
  assert.equal(await db.session.count({ where: { expiresAt: { lte: after } } }), 0, "expired row is removed on use");
});

test("too many failures lock the key, even for the right password, until the window passes", async () => {
  let clock = 1_000_000;
  const limiter = new LoginLimiter(3, 60_000, () => clock);
  for (let i = 0; i < 3; i += 1) assert.equal((await login(db, { email: "admin@example.com", password: "bad bad bad bad" }, limiter)).ok, false);
  assert.deepEqual(await login(db, { email: "admin@example.com", password: PASSWORD }, limiter), { ok: false, reason: "locked" });
  clock += 61_000;
  assert.equal((await login(db, { email: "admin@example.com", password: PASSWORD }, limiter)).ok, true);
});

test("a successful login clears earlier failures", async () => {
  const limiter = new LoginLimiter(3, 60_000);
  await login(db, { email: "admin@example.com", password: "bad bad bad bad" }, limiter);
  await login(db, { email: "admin@example.com", password: "bad bad bad bad" }, limiter);
  assert.ok((await login(db, { email: "admin@example.com", password: PASSWORD }, limiter)).ok);
  await login(db, { email: "admin@example.com", password: "bad bad bad bad" }, limiter);
  await login(db, { email: "admin@example.com", password: "bad bad bad bad" }, limiter);
  assert.ok((await login(db, { email: "admin@example.com", password: PASSWORD }, limiter)).ok, "counter restarted after success");
});

test("the limiter's memory is bounded: a flood of unique keys cannot grow it without limit", () => {
  let now = 1_000_000;
  const lim = new LoginLimiter(8, 15 * 60_000, () => now);
  for (let i = 0; i < 25_000; i++) lim.recordFailure(`attacker-${i}@example.com`);
  assert.ok(lim.size <= 10_000, `size ${lim.size}`);
  // 가장 최근 키는 남아 있어 계속 셈이 된다
  for (let i = 0; i < 8; i++) lim.recordFailure("victim@example.com");
  assert.equal(lim.isLocked("victim@example.com"), true);
});

test("oversized passwords or emails are refused before any hashing and count as a failure", async () => {
  const lim = new LoginLimiter();
  const started = Date.now();
  const res = await login(db, { email: "admin@example.com", password: "x".repeat(5_000_000), limiterKey: "k" }, lim);
  assert.deepEqual(res, { ok: false, reason: "invalid" });
  assert.ok(Date.now() - started < 1000, "no multi-megabyte hash was computed");
  // 길이 상한이 «실제로» 작동하는지: 상한을 넘는 비밀번호가 맞는 값이어도 거절돼야 한다.
  const long = "L".repeat(201);
  await db.user.create({ data: { email: "long@example.com", passwordHash: hashPassword(long) } });
  assert.deepEqual(await login(db, { email: "long@example.com", password: long, limiterKey: "k3" }, lim), { ok: false, reason: "invalid" });
  assert.deepEqual(await login(db, { email: "a".repeat(300) + "@example.com", password: "x", limiterKey: "k2" }, lim), { ok: false, reason: "invalid" });
  for (let i = 0; i < 7; i++) await login(db, { email: "a@b.c", password: "y".repeat(201), limiterKey: "k" }, lim);
  assert.deepEqual(await login(db, { email: "a@b.c", password: "y", limiterKey: "k" }, lim), { ok: false, reason: "locked" });
});
