import { parseOutline, type OutlineNode } from "@planrail/outline";
import { PlanError, splitOutline, toDayNumber, planUnits, MON_FRI, type SplitSpec, type Unit } from "@planrail/schedule";
import type { Db } from "./db";
import { AppError } from "./errors";

const MAX_OUTLINE_CHARS = 200_000;
const MAX_NAME = 120;
const MAX_HOLIDAYS = 500;

/** 브라우저가 보낸 분할 설정에서 알려진 필드만 골라 검증한다. 나머지 키는 저장하지 않는다. */
export function cleanSplit(raw: unknown): SplitSpec {
  const r = (raw ?? {}) as Record<string, unknown>;
  const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : NaN);
  if (r.mode === "level") {
    const level = int(r.level);
    if (level === 1 || level === 2 || level === 3) return { mode: "level", level };
  } else if (r.mode === "manual" && Array.isArray(r.groups) && r.groups.length >= 1 && r.groups.length <= 200) {
    const groups = r.groups.map((g: unknown) => {
      const x = (g ?? {}) as Record<string, unknown>;
      const leaves = int(x.leaves);
      if (typeof x.title !== "string" || x.title.length === 0 || x.title.length > MAX_NAME || !(leaves >= 1 && leaves <= 10_000)) throw new AppError("invalid_input", "split");
      return { title: x.title, leaves };
    });
    return { mode: "manual", groups };
  } else if (r.mode === "equal") {
    const count = int(r.count);
    if (count >= 1 && count <= 200) return { mode: "equal", count };
  }
  throw new AppError("invalid_input", "split");
}

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, " ");
  if (n.length === 0 || n.length > MAX_NAME) throw new AppError("invalid_input", "name");
  return n;
}

export function parseWorkDays(csv: string): number[] {
  const days = csv.split(",").map((s) => Number(s.trim())).filter((n) => csv.trim() !== "" && Number.isInteger(n));
  if (days.length === 0 || days.some((d) => d < 0 || d > 6)) throw new AppError("invalid_input", "workDays");
  return [...new Set(days)].sort();
}

/** 엔진 오류를 화면용 코드로 바꾼다. 그 밖의 오류는 숨기지 않고 그대로 던진다. */
function translate<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof PlanError) {
      if (e.code === "empty_outline") throw new AppError("empty_outline");
      throw new AppError("invalid_input", e.code);
    }
    throw e;
  }
}

export type Preview = { nodes: OutlineNode[]; units: Unit[]; warnings: string[] };

/** 저장 전 미리보기. 저장과 같은 검사를 거치므로 미리보기가 통과하면 저장도 통과한다. */
export function previewTemplate(outlineText: string, rawSplit: SplitSpec): Preview {
  const split = cleanSplit(rawSplit);
  if (outlineText.length > MAX_OUTLINE_CHARS) throw new AppError("invalid_input", "outline_too_long");
  const parsed = parseOutline(outlineText);
  if (parsed.nodes.length === 0) throw new AppError("empty_outline");
  const units = translate(() => splitOutline(parsed.nodes, split));
  return { nodes: parsed.nodes, units, warnings: parsed.warnings };
}

export async function createTemplate(
  db: Db,
  input: { name: string; outlineText: string; split: SplitSpec; workDays?: number[] },
): Promise<{ id: string; unitCount: number }> {
  const name = cleanName(input.name);
  const workDays = input.workDays ?? [...MON_FRI];
  parseWorkDays(workDays.join(","));
  const preview = previewTemplate(input.outlineText, input.split);
  const row = await db.template.create({
    data: {
      name,
      outlineText: input.outlineText,
      nodesJson: JSON.stringify(preview.nodes),
      splitJson: JSON.stringify(cleanSplit(input.split)),
      workDays: workDays.join(","),
    },
  });
  return { id: row.id, unitCount: preview.units.length };
}

export async function listTemplates(db: Db) {
  const rows = await db.template.findMany({ orderBy: { createdAt: "desc" }, include: { _count: { select: { runs: true } } } });
  return rows.map((t) => ({ id: t.id, name: t.name, runCount: t._count.runs, createdAt: t.createdAt }));
}

export async function createTargets(db: Db, names: string[]): Promise<{ id: string; name: string }[]> {
  if (names.length > 200) throw new AppError("invalid_input", "too_many");
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of names) {
    if (raw.trim() === "") continue;
    const name = cleanName(raw);
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(name);
  }
  if (clean.length === 0) throw new AppError("invalid_input", "no_names");
  return db.$transaction(clean.map((name) => db.target.create({ data: { name }, select: { id: true, name: true } })));
}

export async function listTargets(db: Db) {
  return db.target.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, _count: { select: { runs: true } } } });
}

export type AssignResult = { created: string[]; skipped: string[] };

/** 템플릿을 대상 여러 곳에 배정한다. 이미 배정된 대상은 건너뛰고 알린다. 한 곳이라도 틀리면 아무것도 만들지 않는다. */
export async function assignTemplate(
  db: Db,
  input: { templateId: string; targetIds: string[]; startDate: string; endDate: string; holidays?: string[] },
): Promise<AssignResult> {
  const targetIds = [...new Set(input.targetIds)];
  if (targetIds.length === 0 || targetIds.length > 200) throw new AppError("invalid_input", "targets");
  const holidays = input.holidays ?? [];
  if (holidays.length > MAX_HOLIDAYS) throw new AppError("invalid_input", "holidays");
  translate(() => {
    if (toDayNumber(input.endDate) < toDayNumber(input.startDate)) throw new AppError("invalid_input", "range");
    holidays.forEach(toDayNumber);
  });

  const tpl = await db.template.findUnique({ where: { id: input.templateId } });
  if (!tpl) throw new AppError("not_found", "template");
  const nodes = JSON.parse(tpl.nodesJson) as OutlineNode[];
  const split = JSON.parse(tpl.splitJson) as SplitSpec;
  const workDays = parseWorkDays(tpl.workDays);
  const units = translate(() => splitOutline(nodes, split));
  const plan = translate(() => planUnits(units, { start: input.startDate, end: input.endDate, calendar: { workDays, holidays } }));

  return db.$transaction(async (tx) => {
    const found = await tx.target.findMany({ where: { id: { in: targetIds } }, select: { id: true } });
    if (found.length !== targetIds.length) throw new AppError("not_found", "target");
    const existing = await tx.run.findMany({ where: { templateId: tpl.id, targetId: { in: targetIds } }, select: { targetId: true } });
    const skip = new Set(existing.map((r) => r.targetId));
    const created: string[] = [];
    for (const targetId of targetIds) {
      if (skip.has(targetId)) continue;
      const run = await tx.run.create({
        data: {
          templateId: tpl.id,
          targetId,
          startDate: input.startDate,
          endDate: input.endDate,
          workDays: workDays.join(","),
          holidays: holidays.join(","),
          items: {
            create: plan.items.map((it, seq) => ({
              seq,
              unitId: it.unitId,
              title: it.title,
              weight: it.weight,
              startDate: it.startDate,
              dueDate: it.dueDate,
              locked: it.locked,
            })),
          },
        },
        select: { id: true },
      });
      created.push(run.id);
    }
    return { created, skipped: [...skip] };
  });
}
