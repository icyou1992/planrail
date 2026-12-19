import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";
import { AppError } from "./errors";
import { buildTree, percentOf } from "../lib/tree";
import { parseWorkDays } from "./templates";
import { toItemDto } from "./runs";

const TOKEN_BYTES = 32;
export const DEFAULT_EXPIRY_DAYS = 90;
export const MAX_EXPIRY_DAYS = 365;

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export type CreatedLink = { id: string; token: string; expiresAt: Date };

/** 토큰은 이 반환값으로만 한 번 볼 수 있다. DB에는 해시만 남으므로 잃어버리면 새로 만들어야 한다. */
export async function createShareLink(
  db: Db,
  input: { runId: string; label?: string; expiresInDays?: number; showBaseline?: boolean },
  now: Date = new Date(),
): Promise<CreatedLink> {
  const days = input.expiresInDays ?? DEFAULT_EXPIRY_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) throw new AppError("invalid_input", "expiresInDays");
  const label = (input.label ?? "").trim();
  if (label.length > 80) throw new AppError("invalid_input", "label");
  if (!(await db.run.findUnique({ where: { id: input.runId }, select: { id: true } }))) throw new AppError("not_found", "run");

  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(now.getTime() + days * 86_400_000);
  const row = await db.shareLink.create({ data: { runId: input.runId, tokenHash: hashToken(token), label, expiresAt, showGantt: true, showBaseline: input.showBaseline === true } });
  return { id: row.id, token, expiresAt };
}

export async function revokeShareLink(db: Db, linkId: string, now: Date = new Date()): Promise<void> {
  const link = await db.shareLink.findUnique({ where: { id: linkId } });
  if (!link) throw new AppError("not_found", "link");
  if (link.revokedAt) return; // 이미 폐기됨: 폐기 시각을 덮어쓰지 않는다
  await db.shareLink.update({ where: { id: linkId }, data: { revokedAt: now } });
}

/**
 * 링크 받는 사람이 볼 수 있는 것의 «전부». 새 항목을 넣으려면 여기에 일부러 추가해야 하고,
 * 행·표를 통째로 넘기지 않으므로 필드가 늘어도 자동으로 새어 나가지 않는다.
 */
export type PublicView = {
  targetName: string;
  percent: number;
  doneCount: number;
  totalCount: number;
  nextDue: { title: string; dueDate: string } | null;
  completed: string[];
  /** 간트를 허용한 링크에서만. 옛 링크에는 없다. */
  gantt: PublicGantt | null;
};

export type PublicRow = { id: string; kind: "task" | "phase" | "milestone"; depth: number; title: string; startDate: string; dueDate: string; progress: number; baselineStart: string; baselineDue: string };
export type PublicGantt = { endDate: string; holidays: string[]; showBaseline: boolean; rows: PublicRow[]; links: { from: string; to: string }[] };

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,100}$/;

/** 유효하지 않은 이유(모양·없음·폐기·만료)를 구분하지 않고 모두 null. */
export async function publicView(db: Db, token: string, now: Date = new Date()): Promise<PublicView | null> {
  if (!TOKEN_SHAPE.test(token)) return null;
  // 먼저 링크 한 줄만 조회해 없음·폐기·만료는 추가 조회 없이 돌려보낸다(세 경우의 처리량 차이를 없앤다).
  const link = await db.shareLink.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!link || link.revokedAt || (link.expiresAt && link.expiresAt.getTime() <= now.getTime())) return null;
  const run = await db.run.findUnique({
    where: { id: link.runId },
    include: { target: { select: { name: true } }, items: { orderBy: { seq: "asc" } }, dependencies: true },
  });
  if (!run) return null;
  parseWorkDays(run.workDays);

  await db.shareLink.update({ where: { id: link.id }, data: { viewCount: { increment: 1 }, lastViewedAt: now } });

  const tree = buildTree(run.items.map(toItemDto));
  const work = tree.filter((i) => i.kind === "task");
  const open = work.filter((i) => !i.done);
  const next = open.length === 0 ? null : open.reduce((best, i) => (i.dueDate < best.dueDate ? i : best));
  // 여기 적은 필드만 나간다. 고정 여부·작업량·메모·템플릿 이름은 넣지 않는다.
  const gantt: PublicGantt | null = link.showGantt
    ? {
        endDate: run.endDate,
        holidays: run.holidays === "" ? [] : run.holidays.split(","),
        showBaseline: link.showBaseline,
        rows: tree.map((i) => ({
          id: i.unitId, kind: i.kind, depth: i.depth, title: i.title, startDate: i.startDate, dueDate: i.dueDate, progress: i.progress,
          baselineStart: link.showBaseline ? i.baselineStart : "", baselineDue: link.showBaseline ? i.baselineDue : "",
        })),
        links: run.dependencies.map((d) => ({ from: d.fromUnitId, to: d.toUnitId })),
      }
    : null;
  return {
    targetName: run.target.name,
    percent: percentOf(run.items),
    doneCount: work.length - open.length,
    totalCount: work.length,
    nextDue: next ? { title: next.title, dueDate: next.dueDate } : null,
    completed: work.filter((i) => i.done).map((i) => i.title),
    gantt,
  };
}
