import { parseOutline, type OutlineNode } from "@planrail/outline";
import { PlanError, splitOutline, splitTree, toDayNumber, planUnits, MON_FRI, type PlanItem, type SplitSpec, type Tree, type Unit } from "@planrail/schedule";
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

export async function updateTemplate(db: Db, input: { id: string; name: string; outlineText: string; split: SplitSpec }): Promise<void> {
  const name = cleanName(input.name);
  const preview = previewTemplate(input.outlineText, input.split);
  // 이미 적용한 일정은 바꾸지 않는다(복사본이다). 새로 적용할 때부터 반영된다.
  const res = await db.template.updateMany({
    where: { id: input.id },
    data: { name, outlineText: input.outlineText, nodesJson: JSON.stringify(preview.nodes), splitJson: JSON.stringify(cleanSplit(input.split)) },
  });
  if (res.count !== 1) throw new AppError("not_found", "template");
}

/** 템플릿과, 그 템플릿으로 만든 일정·공유 링크를 함께 지운다. 화면은 지우기 전에 개수를 알려 준다. */
export async function deleteTemplate(db: Db, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.run.deleteMany({ where: { templateId: id } });
    const res = await tx.template.deleteMany({ where: { id } });
    if (res.count !== 1) throw new AppError("not_found", "template");
  });
}

/** 같은 이름(대소문자 무시)의 프로젝트는 만들지 않고 duplicates 로 알린다. */
export async function createTargets(db: Db, names: string[]): Promise<{ created: { id: string; name: string }[]; duplicates: string[] }> {
  if (names.length > 200) throw new AppError("invalid_input", "too_many");
  const clean = names.filter((n) => n.trim() !== "").map(cleanName);
  if (clean.length === 0) throw new AppError("invalid_input", "no_names");
  return db.$transaction(async (tx) => {
    const seen = new Set((await tx.target.findMany({ select: { name: true } })).map((t) => t.name.toLowerCase()));
    const created: { id: string; name: string }[] = [];
    const duplicates: string[] = [];
    for (const name of clean) {
      if (seen.has(name.toLowerCase())) {
        duplicates.push(name);
        continue;
      }
      seen.add(name.toLowerCase());
      created.push(await tx.target.create({ data: { name }, select: { id: true, name: true } }));
    }
    return { created, duplicates };
  });
}

export async function renameTarget(db: Db, input: { id: string; name: string }): Promise<void> {
  const name = cleanName(input.name);
  await db.$transaction(async (tx) => {
    const others = await tx.target.findMany({ where: { id: { not: input.id } }, select: { name: true } });
    if (others.some((o) => o.name.toLowerCase() === name.toLowerCase())) throw new AppError("conflict", "duplicate_name");
    const res = await tx.target.updateMany({ where: { id: input.id }, data: { name } });
    if (res.count !== 1) throw new AppError("not_found", "target");
  });
}

export async function deleteTarget(db: Db, id: string): Promise<void> {
  const res = await db.target.deleteMany({ where: { id } });
  if (res.count !== 1) throw new AppError("not_found", "target");
}

export async function listTargets(db: Db) {
  return db.target.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, runs: { orderBy: { createdAt: "asc" }, select: { id: true, template: { select: { name: true } } } } },
  });
}

export type AssignResult = { created: string[]; skipped: string[] };

/** 템플릿을 대상 여러 곳에 배정한다. 이미 배정된 대상은 건너뛰고 알린다. 한 곳이라도 틀리면 아무것도 만들지 않는다. */
export async function assignTemplate(
  db: Db,
  input: { templateId: string; targetIds: string[]; startDate: string; endDate: string; holidays?: string[]; workDays?: number[]; again?: boolean },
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
  const workDays = parseWorkDays((input.workDays ?? parseWorkDays(tpl.workDays)).join(","));
  const tree = translate(() => splitTree(nodes, split));
  const plan = translate(() => planUnits(tree.units, { start: input.startDate, end: input.endDate, calendar: { workDays, holidays } }));
  const { rows, links } = layoutRun(tree, plan.items);
  return db.$transaction(async (tx) => {
    const found = await tx.target.findMany({ where: { id: { in: targetIds } }, select: { id: true } });
    if (found.length !== targetIds.length) throw new AppError("not_found", "target");
    const existing = await tx.run.findMany({ where: { templateId: tpl.id, targetId: { in: targetIds } }, select: { targetId: true } });
    // again=true 면 이미 적용한 프로젝트에도 새 일정을 하나 더 만든다(같은 절차를 다시 하는 경우).
    const skip = new Set(input.again ? [] : existing.map((r) => r.targetId));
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
          items: { create: rows },
          dependencies: { create: links },
        },
        select: { id: true },
      });
      created.push(run.id);
    }
    return { created, skipped: [...skip] };
  });
}

/** 단위를 트리 순서의 행으로 펴고(윗단계는 첫 자식 앞에), 작업끼리 순서대로 잇는다. */
function layoutRun(tree: Tree, items: PlanItem[]) {
  type Row = { seq: number; unitId: string; parentUnitId: string | null; kind: string; title: string; weight: number; startDate: string; dueDate: string; baselineStart: string; baselineDue: string; locked: boolean };
  const rows: Row[] = [];
  const phaseRows = new Map<string, Row>();
  const phases = new Map(tree.phases.map((p) => [p.id, p]));
  const ensure = (id: string, start: string): Row => {
    const made = phaseRows.get(id);
    if (made) return made;
    const p = phases.get(id)!;
    if (p.parentId) ensure(p.parentId, start);
    const row: Row = { seq: rows.length, unitId: p.id, parentUnitId: p.parentId, kind: "phase", title: p.title, weight: 1, startDate: start, dueDate: start, baselineStart: start, baselineDue: start, locked: false };
    rows.push(row);
    phaseRows.set(id, row);
    return row;
  };
  items.forEach((it, i) => {
    const parentId = tree.units[i]!.parentId;
    if (parentId) ensure(parentId, it.startDate);
    rows.push({ seq: rows.length, unitId: it.unitId, parentUnitId: parentId, kind: "task", title: it.title, weight: it.weight, startDate: it.startDate, dueDate: it.dueDate, baselineStart: it.startDate, baselineDue: it.dueDate, locked: it.locked });
    for (let p = parentId ? phaseRows.get(parentId) : undefined; p; p = p.parentUnitId ? phaseRows.get(p.parentUnitId) : undefined) {
      if (it.dueDate > p.dueDate) p.dueDate = p.baselineDue = it.dueDate;
    }
  });
  const links = items.slice(1).map((it, i) => ({ fromUnitId: items[i]!.unitId, toUnitId: it.unitId, lag: it.startDate <= items[i]!.dueDate ? -1 : 0 }));
  return { rows, links };
}
