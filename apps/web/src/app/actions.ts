"use server";

// 서버 동작은 브라우저에서 직접 호출할 수 있는 공개 엔드포인트다.
// 그래서 로그인·설정·로그아웃을 뺀 모든 동작은 withUser() 안에서만 일한다(actions.test.ts 가 구조로 검사한다).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { SplitSpec } from "@planrail/schedule";
import { LoginLimiter, createFirstAdmin, login, logout, needsSetup } from "../server/auth";
import { db } from "../server/db";
import { AppError } from "../server/errors";
import { moveItem, setNote, toggleItem } from "../server/runs";
import { createShareLink, revokeShareLink } from "../server/share";
import { assignTemplate, createTargets, createTemplate, previewTemplate } from "../server/templates";
import { SESSION_COOKIE, clearSessionCookie, limiterKeyFor, requestOrigin, setSessionCookie, withUser } from "../server/session";
import type { MessageKey } from "../lib/messages";
import { cookies } from "next/headers";

export type FormState = { error?: MessageKey; url?: string; saved?: boolean; email?: string };

const ERROR_KEYS: Record<AppError["code"], MessageKey> = {
  unauthorized: "errUnauthorized",
  invalid_input: "errInvalid",
  not_found: "errNotFound",
  conflict: "errConflict",
  empty_outline: "errEmptyOutline",
  setup_closed: "errSetupClosed",
};

/** 알려진 사용자 오류만 문구로 바꾼다. 그 밖의 오류(버그)는 숨기지 않고 그대로 던진다. */
function known(e: unknown): { error: MessageKey } {
  if (e instanceof AppError) return { error: ERROR_KEYS[e.code] };
  throw e;
}

const text = (data: FormData, key: string) => String(data.get(key) ?? "");

// 로그인 실패 횟수 제한(서버 재시작으로 초기화되는 메모리 방식).
const limiter = new LoginLimiter();

export async function setupAction(_prev: FormState, data: FormData): Promise<FormState> {
  try {
    if (!(await needsSetup(db))) throw new AppError("setup_closed");
    await createFirstAdmin(db, { email: text(data, "email"), password: text(data, "password") });
  } catch (e) {
    return { ...known(e), email: text(data, "email") };
  }
  redirect("/login");
}

export async function loginAction(_prev: FormState, data: FormData): Promise<FormState> {
  const email = text(data, "email");
  const result = await login(db, { email, password: text(data, "password"), limiterKey: limiterKeyFor(email) }, limiter);
  if (!result.ok) return { error: result.reason === "locked" ? "errLocked" : "errBadLogin", email };
  await setSessionCookie(result.token, result.expiresAt);
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  await logout(db, (await cookies()).get(SESSION_COOKIE)?.value);
  await clearSessionCookie();
  redirect("/login");
}

export type PreviewState = { ok: true; count: number; titles: string[] } | { ok: false; error: MessageKey };

export async function previewAction(input: { outlineText: string; split: SplitSpec }): Promise<PreviewState> {
  return withUser(async () => {
    try {
      const p = previewTemplate(String(input.outlineText), input.split);
      return { ok: true as const, count: p.units.length, titles: p.units.slice(0, 50).map((u) => u.title) };
    } catch (e) {
      return { ok: false as const, ...known(e) };
    }
  });
}

export async function createTemplateAction(input: { name: string; outlineText: string; split: SplitSpec }): Promise<FormState> {
  const id = await withUser(async () => {
    try {
      return (await createTemplate(db, { name: String(input.name), outlineText: String(input.outlineText), split: input.split })).id;
    } catch (e) {
      return known(e);
    }
  });
  if (typeof id !== "string") return id;
  revalidatePath("/");
  redirect(`/templates/${id}`);
}

export async function addTargetsAction(_prev: FormState, data: FormData): Promise<FormState> {
  return withUser(async () => {
    try {
      await createTargets(db, text(data, "names").split("\n"));
    } catch (e) {
      return known(e);
    }
    revalidatePath("/");
    return { saved: true };
  });
}

export async function assignAction(_prev: FormState, data: FormData): Promise<FormState> {
  const skipped = await withUser(async () => {
    try {
      const holidays = text(data, "holidays").split(/[\s,]+/).filter(Boolean);
      const res = await assignTemplate(db, {
        templateId: text(data, "templateId"),
        targetIds: data.getAll("targetIds").map(String),
        startDate: text(data, "startDate"),
        endDate: text(data, "endDate"),
        holidays,
      });
      return res.skipped.length;
    } catch (e) {
      return known(e);
    }
  });
  if (typeof skipped !== "number") return skipped;
  revalidatePath("/timeline");
  redirect(skipped > 0 ? `/timeline?skipped=${skipped}` : "/timeline");
}

export async function toggleAction(input: { runId: string; unitId: string; done: boolean }): Promise<{ ok: boolean }> {
  return withUser(async () => {
    try {
      await toggleItem(db, { runId: String(input.runId), unitId: String(input.unitId), done: Boolean(input.done) });
    } catch (e) {
      known(e);
      return { ok: false };
    }
    revalidatePath(`/runs/${input.runId}`);
    revalidatePath("/timeline");
    return { ok: true };
  });
}

export type MoveState =
  | { ok: true; moved: boolean; overflow: string[]; conflicts: { lockedId: string; itemId: string }[] }
  | { ok: false; error: MessageKey };

export async function moveAction(input: { runId: string; unitId: string; newStartDate: string }): Promise<MoveState> {
  return withUser(async () => {
    try {
      const r = await moveItem(db, { runId: String(input.runId), unitId: String(input.unitId), newStartDate: String(input.newStartDate) });
      revalidatePath("/timeline");
      return { ok: true as const, moved: r.moved, overflow: r.overflow, conflicts: r.conflicts };
    } catch (e) {
      return { ok: false as const, ...known(e) };
    }
  });
}

export async function noteAction(_prev: FormState, data: FormData): Promise<FormState> {
  return withUser(async () => {
    try {
      await setNote(db, { runId: text(data, "runId"), note: text(data, "note") });
    } catch (e) {
      return known(e);
    }
    revalidatePath(`/runs/${text(data, "runId")}`);
    return { saved: true };
  });
}

export async function createLinkAction(_prev: FormState, data: FormData): Promise<FormState> {
  return withUser(async () => {
    try {
      const days = Number(text(data, "days") || "90");
      const link = await createShareLink(db, { runId: text(data, "runId"), label: text(data, "label"), expiresInDays: days });
      revalidatePath(`/runs/${text(data, "runId")}`);
      return { url: `${await requestOrigin()}/s/${link.token}` };
    } catch (e) {
      return known(e);
    }
  });
}

export async function revokeLinkAction(data: FormData): Promise<void> {
  await withUser(async () => {
    await revokeShareLink(db, text(data, "linkId"));
    revalidatePath(`/runs/${text(data, "runId")}`);
  });
}
