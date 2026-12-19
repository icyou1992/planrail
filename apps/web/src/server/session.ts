import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { sessionUser } from "./auth";
import { AppError } from "./errors";
import { pickLocale, translate, type Locale, type MessageKey } from "../lib/messages";

export const SESSION_COOKIE = "planrail_session";

export async function currentUser() {
  return sessionUser(db, (await cookies()).get(SESSION_COOKIE)?.value);
}

/** 페이지용: 로그인이 없으면 로그인 화면으로 보낸다. */
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

/** 서버 동작용: 로그인이 없으면 오류. 동작은 공개 엔드포인트이므로 모든 동작이 이걸 거친다. */
export async function withUser<T>(fn: (user: { id: string; email: string }) => Promise<T>): Promise<T> {
  const user = await currentUser();
  if (!user) throw new AppError("unauthorized");
  return fn(user);
}

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.PLANRAIL_INSECURE_COOKIES !== "1",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function getLocale(): Promise<Locale> {
  return pickLocale((await cookies()).get("lang")?.value, (await headers()).get("accept-language"));
}

export async function getT() {
  const locale = await getLocale();
  return { locale, t: (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars) };
}

/**
 * 로그인 시도 제한 키는 «이메일»만 쓴다. x-forwarded-for 는 요청자가 마음대로 적을 수 있어(맨 앞 값),
 * 그것을 키에 넣으면 헤더만 바꿔 제한을 우회할 수 있다. 대신 관리자 계정을 노린 시도가 8번 쌓이면
 * 15분간 잠기는 것을 받아들인다(1인 도구에서 무차별 대입 차단이 더 중요).
 */
export function limiterKeyFor(email: string): string {
  return email.trim().toLowerCase().slice(0, 254);
}

export async function requestOrigin(): Promise<string> {
  if (process.env.PLANRAIL_PUBLIC_URL) return process.env.PLANRAIL_PUBLIC_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3100";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
