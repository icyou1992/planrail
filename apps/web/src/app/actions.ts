"use server";

// 로그인은 없다. 접근 제한은 앞단 프록시가 하고, /s/… 로는 이 동작들이 불리지 않게 middleware 가 막는다(lib/guard.ts).
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { SplitSpec } from "@planrail/schedule";
import { db } from "../server/db";
import { AppError } from "../server/errors";
import { addItem, deleteItem, deleteRun, moveItem, resizeItem, restoreDates, setNote, toggleItem, updateItem, updateRun, type DateSnapshot } from "../server/runs";
import { createShareLink, revokeShareLink } from "../server/share";
import { assignTemplate, createTargets, createTemplate, deleteTarget, deleteTemplate, previewTemplate, renameTarget, updateTemplate } from "../server/templates";
import { requestOrigin } from "../server/web";
import type { MessageKey } from "../lib/messages";

export type FormState = { error?: MessageKey; url?: string; saved?: boolean; duplicates?: string };
export type Result = { ok: true } | { ok: false; error: MessageKey };

const ERROR_KEYS: Record<AppError["code"], MessageKey> = {
  invalid_input: "errInvalid",
  not_found: "errNotFound",
  conflict: "errConflict",
  empty_outline: "errEmptyOutline",
};

/** 알려진 사용자 오류만 문구로 바꾼다. 그 밖의 오류(버그)는 숨기지 않고 그대로 던진다. */
function known(e: unknown): { error: MessageKey } {
  if (e instanceof AppError) return { error: ERROR_KEYS[e.code] };
  throw e;
}

const text = (data: FormData, key: string) => String(data.get(key) ?? "");
const list = (value: string) => value.split(/[\s,]+/).filter(Boolean);
const days = (data: FormData) => data.getAll("workDays").map(Number);
const refresh = () => revalidatePath("/", "layout");

async function run(fn: () => Promise<unknown>): Promise<Result> {
  try {
    await fn();
  } catch (e) {
    return { ok: false, ...known(e) };
  }
  refresh();
  return { ok: true };
}

export async function setLanguageAction(data: FormData): Promise<void> {
  const lang = text(data, "lang") === "ko" ? "ko" : "en";
  (await cookies()).set("lang", lang, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  refresh();
}

export type PreviewState = { ok: true; count: number; titles: string[] } | { ok: false; error: MessageKey };

export async function previewAction(input: { outlineText: string; split: SplitSpec }): Promise<PreviewState> {
  try {
    const p = previewTemplate(String(input.outlineText), input.split);
    return { ok: true, count: p.units.length, titles: p.units.slice(0, 50).map((u) => u.title) };
  } catch (e) {
    return { ok: false, ...known(e) };
  }
}

export async function saveTemplateAction(input: { id?: string; name: string; outlineText: string; split: SplitSpec }): Promise<FormState> {
  const args = { name: String(input.name), outlineText: String(input.outlineText), split: input.split };
  let id = input.id ? String(input.id) : "";
  try {
    if (id) await updateTemplate(db, { id, ...args });
    else id = (await createTemplate(db, args)).id;
  } catch (e) {
    return known(e);
  }
  refresh();
  if (input.id) return { saved: true };
  redirect(`/templates/${id}`);
}

export async function deleteTemplateAction(id: string): Promise<Result> {
  return run(() => deleteTemplate(db, String(id)));
}

export async function addTargetsAction(_prev: FormState, data: FormData): Promise<FormState> {
  try {
    const res = await createTargets(db, text(data, "names").split("\n"));
    refresh();
    return { saved: true, duplicates: res.duplicates.join(", ") };
  } catch (e) {
    return known(e);
  }
}

export async function renameTargetAction(input: { id: string; name: string }): Promise<Result> {
  return run(() => renameTarget(db, { id: String(input.id), name: String(input.name) }));
}

export async function deleteTargetAction(id: string): Promise<Result> {
  return run(() => deleteTarget(db, String(id)));
}

export async function assignAction(_prev: FormState, data: FormData): Promise<FormState> {
  let skipped = 0;
  try {
    const res = await assignTemplate(db, {
      templateId: text(data, "templateId"),
      targetIds: data.getAll("targetIds").map(String),
      startDate: text(data, "startDate"),
      endDate: text(data, "endDate"),
      holidays: list(text(data, "holidays")),
      workDays: days(data),
      again: data.get("again") === "on",
    });
    skipped = res.skipped.length;
  } catch (e) {
    return known(e);
  }
  refresh();
  redirect(skipped > 0 ? `/timeline?skipped=${skipped}` : "/timeline");
}

export async function updateRunAction(_prev: FormState, data: FormData): Promise<FormState> {
  const res = await run(() =>
    updateRun(db, { runId: text(data, "runId"), startDate: text(data, "startDate"), endDate: text(data, "endDate"), holidays: list(text(data, "holidays")), workDays: days(data) }),
  );
  return res.ok ? { saved: true } : { error: res.error };
}

export async function deleteRunAction(runId: string): Promise<Result> {
  return run(() => deleteRun(db, String(runId)));
}

export async function toggleAction(input: { runId: string; unitId: string; done: boolean }): Promise<Result> {
  return run(() => toggleItem(db, { runId: String(input.runId), unitId: String(input.unitId), done: Boolean(input.done) }));
}

export type ItemInput = { runId: string; unitId: string; title: string; startDate: string; dueDate: string; locked: boolean };

export async function updateItemAction(i: ItemInput): Promise<Result> {
  return run(() =>
    updateItem(db, { runId: String(i.runId), unitId: String(i.unitId), title: String(i.title), startDate: String(i.startDate), dueDate: String(i.dueDate), locked: Boolean(i.locked) }),
  );
}

export async function addItemAction(i: { runId: string; afterUnitId?: string; title: string; startDate: string; dueDate: string }): Promise<Result> {
  return run(() =>
    addItem(db, { runId: String(i.runId), afterUnitId: i.afterUnitId ? String(i.afterUnitId) : undefined, title: String(i.title), startDate: String(i.startDate), dueDate: String(i.dueDate) }),
  );
}

export async function deleteItemAction(i: { runId: string; unitId: string }): Promise<Result> {
  return run(() => deleteItem(db, { runId: String(i.runId), unitId: String(i.unitId) }));
}

export type MoveState =
  | { ok: true; moved: boolean; overflow: string[]; conflicts: { lockedId: string; itemId: string }[]; previous: DateSnapshot }
  | { ok: false; error: MessageKey };

/** 끌기 결과. kind "move" 는 막대 옮기기, "resize" 는 마감 끝 끌기. */
export async function moveAction(input: { runId: string; unitId: string; kind: "move" | "resize"; date: string; following: boolean }): Promise<MoveState> {
  try {
    const base = { runId: String(input.runId), unitId: String(input.unitId) };
    const r =
      input.kind === "resize"
        ? await resizeItem(db, { ...base, newDueDate: String(input.date), shiftFollowing: Boolean(input.following) })
        : await moveItem(db, { ...base, newStartDate: String(input.date), mode: input.following ? "following" : "single" });
    refresh();
    return { ok: true, moved: r.moved, overflow: r.overflow, conflicts: r.conflicts, previous: r.previous };
  } catch (e) {
    return { ok: false, ...known(e) };
  }
}

export async function undoAction(input: { runId: string; items: DateSnapshot }): Promise<Result> {
  return run(() =>
    restoreDates(db, { runId: String(input.runId), items: input.items.map((i) => ({ unitId: String(i.unitId), startDate: String(i.startDate), dueDate: String(i.dueDate) })) }),
  );
}

export async function noteAction(_prev: FormState, data: FormData): Promise<FormState> {
  const res = await run(() => setNote(db, { runId: text(data, "runId"), note: text(data, "note") }));
  return res.ok ? { saved: true } : { error: res.error };
}

export async function createLinkAction(_prev: FormState, data: FormData): Promise<FormState> {
  try {
    const link = await createShareLink(db, { runId: text(data, "runId"), label: text(data, "label"), expiresInDays: Number(text(data, "days") || "90") });
    refresh();
    return { url: `${await requestOrigin()}/s/${link.token}` };
  } catch (e) {
    return known(e);
  }
}

export async function revokeLinkAction(data: FormData): Promise<void> {
  await revokeShareLink(db, text(data, "linkId"));
  refresh();
}
