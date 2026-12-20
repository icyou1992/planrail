"use server";

// 로그인은 없다. 접근 제한은 앞단 프록시가 하고, /s/… 로는 이 동작들이 불리지 않게 middleware 가 막는다(lib/guard.ts).
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { splitTree, type SplitSpec } from "@planrail/schedule";
import { db } from "../server/db";
import { AppError } from "../server/errors";
import { addItem, deleteItem, deleteRun, linkItems, moveItem, rebaseline, resizeItem, restoreDates, setNote, unlinkItems, updateItem, updateRun, type DateSnapshot, type MoveResult } from "../server/runs";
import { createShareLink, revokeShareLink } from "../server/share";
import { assignTemplate, createTargets, createTemplate, deleteTarget, deleteTemplate, previewTemplate, renameTarget, updateTemplate } from "../server/templates";
import { requestOrigin } from "../server/web";
import type { MessageKey } from "../lib/messages";
import type { Kind } from "../lib/tree";

export type FormState = { error?: MessageKey; url?: string; saved?: boolean; duplicates?: string; warnings?: MessageKey[] };
export type Result = { ok: true } | { ok: false; error: MessageKey };

const ERROR_KEYS: Record<AppError["code"], MessageKey> = {
  invalid_input: "errInvalid",
  not_found: "errNotFound",
  conflict: "errConflict",
  empty_outline: "errEmptyOutline",
};

const DETAIL_KEYS: Record<string, MessageKey> = { cycle: "errCycle", item_locked: "errLocked", item_done: "errDone", depth: "errDepth" };

/** 알려진 사용자 오류만 문구로 바꾼다. 그 밖의 오류(버그)는 숨기지 않고 그대로 던진다. */
function known(e: unknown): { error: MessageKey } {
  if (e instanceof AppError) return { error: DETAIL_KEYS[e.message] ?? ERROR_KEYS[e.code] };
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

export type PreviewState = { ok: true; count: number; shown: number; lines: { title: string; depth: number; phase: boolean }[] } | { ok: false; error: MessageKey };

export async function previewAction(input: { outlineText: string; split: SplitSpec }): Promise<PreviewState> {
  try {
    const p = previewTemplate(String(input.outlineText), input.split);
    const tree = splitTree(p.nodes, input.split);
    const lines: { title: string; depth: number; phase: boolean }[] = [];
    const listed = new Set<string>();
    const depthOf = (id: string | null): number => (id === null ? 0 : 1 + depthOf(tree.phases.find((x) => x.id === id)?.parentId ?? null));
    const openPhase = (id: string | null) => {
      const phase = tree.phases.find((x) => x.id === id);
      if (!phase || listed.has(phase.id)) return;
      openPhase(phase.parentId);
      listed.add(phase.id);
      lines.push({ title: phase.title, depth: depthOf(phase.parentId), phase: true });
    };
    for (const u of tree.units.slice(0, 50)) {
      openPhase(u.parentId);
      lines.push({ title: u.title, depth: depthOf(u.parentId), phase: false });
    }
    return { ok: true, count: p.units.length, shown: Math.min(50, tree.units.length), lines };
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
    const targetIds = data.getAll("targetIds").map(String);
    const names = text(data, "newNames").split("\n").filter((n) => n.trim());
    if (names.length > 0) {
      // 같은 이름이 이미 있으면 그 프로젝트를 쓴다(적용이 한 번 실패한 뒤 다시 눌러도 같게 동작).
      const made = await createTargets(db, names);
      targetIds.push(...made.created.map((c) => c.id));
      const dup = new Set(made.duplicates.map((d) => d.toLowerCase()));
      if (dup.size > 0) targetIds.push(...(await db.target.findMany()).filter((x) => dup.has(x.name.toLowerCase())).map((x) => x.id));
      refresh();
    }
    const res = await assignTemplate(db, {
      templateId: text(data, "templateId"),
      targetIds,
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
  redirect(`/?applied=${Date.now()}${skipped > 0 ? `&skipped=${skipped}` : ""}`);
}

export async function updateRunAction(_prev: FormState, data: FormData): Promise<FormState> {
  try {
    const res = await updateRun(db, { runId: text(data, "runId"), startDate: text(data, "startDate"), endDate: text(data, "endDate"), holidays: list(text(data, "holidays")), workDays: days(data) });
    refresh();
    const warnings: MessageKey[] = [...(res.overflow.length ? ["overflowNote" as const] : []), ...(res.conflicts.length ? ["redistributeConflict" as const] : [])];
    return { saved: true, warnings };
  } catch (e) {
    return known(e);
  }
}

export async function deleteRunAction(runId: string): Promise<Result> {
  return run(() => deleteRun(db, String(runId)));
}

export type ItemInput = { runId: string; unitId: string; title: string; startDate: string; dueDate: string; locked: boolean; progress: number };
export type MoveState = ({ ok: true } & MoveResult) | { ok: false; error: MessageKey };

async function moving(fn: () => Promise<MoveResult>): Promise<MoveState> {
  try {
    const r = await fn();
    refresh();
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, ...known(e) };
  }
}

export async function updateItemAction(i: ItemInput): Promise<MoveState> {
  return moving(() =>
    updateItem(db, { runId: String(i.runId), unitId: String(i.unitId), title: String(i.title), startDate: String(i.startDate), dueDate: String(i.dueDate), locked: Boolean(i.locked), progress: Number(i.progress) }),
  );
}

export async function addItemAction(i: { runId: string; kind: Kind; parentId?: string; afterUnitId?: string; title: string; startDate: string; dueDate: string }): Promise<Result> {
  return run(() =>
    addItem(db, {
      runId: String(i.runId),
      kind: i.kind,
      parentId: i.parentId ? String(i.parentId) : undefined,
      afterUnitId: i.afterUnitId ? String(i.afterUnitId) : undefined,
      title: String(i.title),
      startDate: String(i.startDate),
      dueDate: String(i.dueDate),
    }),
  );
}

export async function deleteItemAction(i: { runId: string; unitId: string }): Promise<Result> {
  return run(() => deleteItem(db, { runId: String(i.runId), unitId: String(i.unitId) }));
}

/** 막대 끌기. unitId 가 없으면 프로젝트 전체. */
export async function moveAction(input: { runId: string; unitId?: string; kind: "move" | "resize"; date: string }): Promise<MoveState> {
  const runId = String(input.runId);
  const unitId = input.unitId ? String(input.unitId) : undefined;
  return moving(() =>
    input.kind === "resize" && unitId ? resizeItem(db, { runId, unitId, newDueDate: String(input.date) }) : moveItem(db, { runId, unitId, newStartDate: String(input.date) }),
  );
}

export async function linkAction(i: { runId: string; from: string; to: string; lag?: number }): Promise<MoveState> {
  return moving(() => linkItems(db, { runId: String(i.runId), from: String(i.from), to: String(i.to), lag: i.lag === undefined ? undefined : Number(i.lag) }));
}

export async function unlinkAction(i: { runId: string; from: string; to: string }): Promise<Result> {
  return run(() => unlinkItems(db, { runId: String(i.runId), from: String(i.from), to: String(i.to) }));
}

export async function rebaselineAction(runId: string): Promise<Result> {
  return run(() => rebaseline(db, String(runId)));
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
    const link = await createShareLink(db, { runId: text(data, "runId"), label: text(data, "label"), expiresInDays: Number(text(data, "days") || "90"), showBaseline: data.get("showBaseline") === "on" });
    refresh();
    return { url: `${await requestOrigin()}/s/${link.token}` };
  } catch (e) {
    return known(e);
  }
}

export async function revokeLinkAction(data: FormData): Promise<void> {
  try {
    await revokeShareLink(db, text(data, "linkId"));
  } catch (e) {
    // 다른 창에서 일정이 지워져 링크가 이미 없으면, 목록을 새로 읽는 것으로 충분하다.
    if (!(e instanceof AppError && e.code === "not_found")) throw e;
  }
  refresh();
}
