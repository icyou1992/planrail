import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Db } from "./db";
import { AppError } from "./errors";

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
export const SESSION_DAYS = 14;
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;
const LIMITER_MAX_KEYS = 10_000;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, n, r, p, salt, hash] = stored.split("$");
    if (scheme !== "scrypt" || !n || !r || !p || !salt || !hash) return false;
    const expected = Buffer.from(hash, "base64");
    const actual = scryptSync(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// 없는 계정으로 로그인해도 같은 시간이 걸리도록, 없을 때는 이 해시와 비교한다(응답 시간으로 계정 존재를 알아내지 못하게).
const DUMMY_HASH = hashPassword("planrail-dummy-password");

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function normalizeEmail(email: string): string {
  const e = email.trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new AppError("invalid_input", "email");
  return e;
}

function assertPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH || password.length > 200) throw new AppError("invalid_input", "password");
}

export async function needsSetup(db: Db): Promise<boolean> {
  return (await db.user.count()) === 0;
}

/** 사용자가 한 명도 없을 때만 된다. 두 요청이 동시에 와도 트랜잭션 안에서 다시 센다. */
export async function createFirstAdmin(db: Db, input: { email: string; password: string }): Promise<{ id: string }> {
  const email = normalizeEmail(input.email);
  assertPassword(input.password);
  const passwordHash = hashPassword(input.password);
  return db.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) throw new AppError("setup_closed");
    const user = await tx.user.create({ data: { email, passwordHash } });
    return { id: user.id };
  });
}

/** 같은 키로 실패가 쌓이면 잠근다. 서버 재시작으로 초기화되는 메모리 방식이라 «느리게 만드는 것»이 목적이다. */
export class LoginLimiter {
  private readonly fails = new Map<string, number[]>();
  constructor(
    private readonly max = 8,
    private readonly windowMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.fails.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }
  isLocked(key: string): boolean {
    return this.recent(key).length >= this.max;
  }
  recordFailure(key: string): void {
    this.fails.set(key, [...this.recent(key), this.now()]);
    // 없는 이메일을 마구 보내 키를 무한히 늘리는 공격을 막는다: 상한을 넘으면 만료된 키부터, 그래도 많으면 오래된 키부터 버린다.
    if (this.fails.size > LIMITER_MAX_KEYS) {
      for (const k of [...this.fails.keys()]) {
        this.recent(k);
        if (this.fails.size <= LIMITER_MAX_KEYS) break;
      }
      for (const k of this.fails.keys()) {
        if (this.fails.size <= LIMITER_MAX_KEYS) break;
        this.fails.delete(k);
      }
    }
  }
  get size(): number {
    return this.fails.size;
  }
  reset(key: string): void {
    this.fails.delete(key);
  }
}

export type LoginResult = { ok: true; token: string; expiresAt: Date } | { ok: false; reason: "invalid" | "locked" };

export async function login(
  db: Db,
  input: { email: string; password: string; limiterKey?: string },
  limiter: LoginLimiter,
  now: Date = new Date(),
): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();
  const key = input.limiterKey ?? email;
  if (limiter.isLocked(key)) return { ok: false, reason: "locked" };
  // 해시 계산은 동기라 이벤트 루프를 막는다. 가입 때와 같은 상한을 넘는 입력은 계산 전에 실패로 센다.
  if (input.password.length > MAX_PASSWORD_LENGTH || email.length > 254) {
    limiter.recordFailure(key);
    return { ok: false, reason: "invalid" };
  }

  const user = await db.user.findUnique({ where: { email } });
  const good = verifyPassword(input.password, user?.passwordHash ?? DUMMY_HASH) && user !== null;
  if (!good || !user) {
    limiter.recordFailure(key);
    return { ok: false, reason: "invalid" };
  }
  limiter.reset(key);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  await db.session.create({ data: { id: sha256(token), userId: user.id, expiresAt } });
  return { ok: true, token, expiresAt };
}

export async function sessionUser(db: Db, token: string | undefined, now: Date = new Date()): Promise<{ id: string; email: string } | null> {
  if (!token || token.length > 200) return null;
  const session = await db.session.findUnique({ where: { id: sha256(token) }, include: { user: true } });
  if (!session) return null;
  if (session.expiresAt.getTime() <= now.getTime()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  return { id: session.user.id, email: session.user.email };
}

export async function logout(db: Db, token: string | undefined): Promise<void> {
  if (!token) return;
  await db.session.deleteMany({ where: { id: sha256(token) } });
}
