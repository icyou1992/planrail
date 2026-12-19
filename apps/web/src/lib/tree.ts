import { toDayNumber } from "@planrail/schedule";

export type Kind = "task" | "phase" | "milestone";
export type ItemDto = {
  unitId: string;
  parentId: string | null;
  kind: Kind;
  title: string;
  startDate: string;
  dueDate: string;
  weight: number;
  progress: number;
  done: boolean;
  locked: boolean;
  baselineStart: string;
  baselineDue: string;
};
export type LinkDto = { from: string; to: string; lag: number };
/** 트리 순서로 늘어놓은 행. 단계의 날짜·진척률은 자식에서 계산한 값이다. */
export type Node = ItemDto & { depth: number; childCount: number };

/** 작업량 가중 진척률. 단계·마일스톤은 분모에서 뺀다. */
export function percentOf(items: readonly { kind: string; weight: number; progress: number }[]): number {
  const tasks = items.filter((i) => i.kind === "task");
  const total = tasks.reduce((s, i) => s + i.weight, 0);
  return total <= 0 ? 0 : Math.round(tasks.reduce((s, i) => s + i.weight * i.progress, 0) / total);
}

const earliest = (a: string, b: string) => (toDayNumber(a) <= toDayNumber(b) ? a : b);
const latest = (a: string, b: string) => (toDayNumber(a) >= toDayNumber(b) ? a : b);

/** items 는 seq 순. 부모를 잃은 항목은 맨 위 단계로 보여 준다(숨기지 않는다). */
export function buildTree(items: readonly ItemDto[]): Node[] {
  const ids = new Set(items.map((i) => i.unitId));
  const children = new Map<string | null, ItemDto[]>();
  for (const item of items) {
    const key = item.parentId && ids.has(item.parentId) ? item.parentId : null;
    children.set(key, [...(children.get(key) ?? []), item]);
  }
  const out: Node[] = [];
  const walk = (parent: string | null, depth: number): ItemDto[] => {
    const leaves: ItemDto[] = [];
    for (const item of children.get(parent) ?? []) {
      const node: Node = { ...item, depth, childCount: children.get(item.unitId)?.length ?? 0 };
      out.push(node);
      if (item.kind !== "phase") {
        leaves.push(item);
        continue;
      }
      const below = walk(item.unitId, depth + 1);
      if (below.length > 0) {
        const spans = below.reduce(
          (s, l) => ({ start: earliest(s.start, l.startDate), due: latest(s.due, l.dueDate), bs: earliest(s.bs, l.baselineStart || l.startDate), bd: latest(s.bd, l.baselineDue || l.dueDate) }),
          { start: below[0]!.startDate, due: below[0]!.dueDate, bs: below[0]!.baselineStart || below[0]!.startDate, bd: below[0]!.baselineDue || below[0]!.dueDate },
        );
        Object.assign(node, { startDate: spans.start, dueDate: spans.due, baselineStart: spans.bs, baselineDue: spans.bd, progress: percentOf(below), done: below.every((l) => l.done) });
      }
      leaves.push(...below);
    }
    return leaves;
  };
  walk(null, 0);
  return out;
}

/** unitId 아래 모든 항목(자신 제외). */
export function descendants(items: readonly { unitId: string; parentId: string | null }[], unitId: string): string[] {
  const out: string[] = [];
  const queue = [unitId];
  while (queue.length > 0) {
    const at = queue.shift() as string;
    for (const i of items) if (i.parentId === at && !out.includes(i.unitId) && i.unitId !== unitId) {
      out.push(i.unitId);
      queue.push(i.unitId);
    }
  }
  return out;
}

/** 단계를 옮기면 실제로 움직이는 것이 있는가(끝나지 않고 고정되지 않은 작업·마일스톤). */
export function hasOpenWork(items: readonly ItemDto[], phaseId: string): boolean {
  const below = new Set(descendants(items, phaseId));
  return items.some((i) => below.has(i.unitId) && i.kind !== "phase" && !i.done && !i.locked);
}
