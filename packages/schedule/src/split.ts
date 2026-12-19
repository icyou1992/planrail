import { PlanError } from "./errors.ts";

/** 목차 노드의 최소 모양. outline 패키지의 노드가 그대로 들어맞는다. */
export type PlanNode = {
  title: string;
  /** 작업량. 잎(leaf) 노드만 읽고, 없으면 1. */
  weight?: number;
  children?: readonly PlanNode[];
};

export type Unit = {
  id: string;
  title: string;
  weight: number;
  /** 반복 예외로 생긴 사본의 회차(2부터). 원본은 비어 있다. */
  round?: number;
};

export type SplitSpec =
  | { mode: "level"; level: 1 | 2 | 3 }
  | { mode: "equal"; count: number }
  | { mode: "manual"; groups: readonly { title: string; leaves: number }[] };

type Leaf = { title: string; weight: number };

function leafWeight(node: PlanNode): number {
  const w = node.weight ?? 1;
  if (!Number.isFinite(w) || w <= 0) throw new PlanError("invalid_option", `weight must be > 0: ${node.title}`);
  return w;
}

function isLeaf(node: PlanNode): boolean {
  return !node.children || node.children.length === 0;
}

function weightOf(node: PlanNode): number {
  if (isLeaf(node)) return leafWeight(node);
  return (node.children ?? []).reduce((sum, child) => sum + weightOf(child), 0);
}

function collectLeaves(nodes: readonly PlanNode[], out: Leaf[] = []): Leaf[] {
  for (const node of nodes) {
    if (isLeaf(node)) out.push({ title: node.title, weight: leafWeight(node) });
    else collectLeaves(node.children ?? [], out);
  }
  return out;
}

const unitId = (index: number) => `u${index + 1}`;

/**
 * 목차를 일정 단위(Unit)로 쪼갠다.
 *  - level: 지정한 깊이의 노드가 한 단위. 그 깊이에 못 닿는 잎은 그대로 한 단위.
 *  - equal: 잎을 순서대로 count 묶음으로, 작업량 합이 비슷하게(빈 묶음 없이).
 *  - manual: 사용자가 묶음별 잎 개수를 직접 정한다. 합이 잎 수와 같아야 한다.
 */
export function splitOutline(nodes: readonly PlanNode[], spec: SplitSpec): Unit[] {
  if (nodes.length === 0) throw new PlanError("empty_outline", "outline has no nodes");

  if (spec.mode === "level") {
    const units: Unit[] = [];
    const walk = (list: readonly PlanNode[], depth: number) => {
      for (const node of list) {
        if (depth === spec.level || isLeaf(node)) {
          units.push({ id: unitId(units.length), title: node.title, weight: weightOf(node) });
        } else {
          walk(node.children ?? [], depth + 1);
        }
      }
    };
    walk(nodes, 1);
    return units;
  }

  const leaves = collectLeaves(nodes);

  if (spec.mode === "manual") {
    const total = spec.groups.reduce((sum, g) => sum + g.leaves, 0);
    if (spec.groups.some((g) => !Number.isInteger(g.leaves) || g.leaves < 1) || total !== leaves.length) {
      throw new PlanError("split_mismatch", `groups cover ${total} leaves but the outline has ${leaves.length}`);
    }
    let at = 0;
    return spec.groups.map((g, i) => {
      const slice = leaves.slice(at, at + g.leaves);
      at += g.leaves;
      return { id: unitId(i), title: g.title, weight: slice.reduce((s, l) => s + l.weight, 0) };
    });
  }

  const count = Math.min(spec.count, leaves.length);
  if (!Number.isInteger(spec.count) || spec.count < 1) throw new PlanError("invalid_option", `count must be >= 1: ${spec.count}`);
  const total = leaves.reduce((s, l) => s + l.weight, 0);
  const cumulative: number[] = [];
  leaves.reduce((acc, l, i) => {
    cumulative[i] = acc + l.weight;
    return cumulative[i] as number;
  }, 0);

  const units: Unit[] = [];
  let start = 0;
  for (let g = 1; g <= count; g += 1) {
    const remainingGroups = count - g;
    let end: number;
    if (g === count) {
      end = leaves.length - 1;
    } else {
      const target = (g * total) / count - 1e-9;
      end = start;
      while (end < leaves.length - 1 && (cumulative[end] as number) < target) end += 1;
      end = Math.min(end, leaves.length - 1 - remainingGroups); // 뒤 묶음이 비지 않게
    }
    const slice = leaves.slice(start, end + 1);
    const first = (slice[0] as Leaf).title;
    const last = (slice[slice.length - 1] as Leaf).title;
    units.push({
      id: unitId(units.length),
      title: slice.length === 1 ? first : `${first} – ${last}`,
      weight: slice.reduce((s, l) => s + l.weight, 0),
    });
    start = end + 1;
  }
  return units;
}

export type Phase = { id: string; title: string; parentId: string | null };
export type Tree = { phases: Phase[]; units: (Unit & { parentId: string | null })[] };

/**
 * splitOutline 과 같은 단위에 «윗단계» 를 붙인다. level 모드 2·3단계에서만 단계가 생기고,
 * equal·manual 모드는 묶음이 단계 경계를 넘을 수 있어 평면이다.
 */
export function splitTree(nodes: readonly PlanNode[], spec: SplitSpec): Tree {
  const units = splitOutline(nodes, spec);
  if (spec.mode !== "level") return { phases: [], units: units.map((u) => ({ ...u, parentId: null })) };
  const phases: Phase[] = [];
  const parents: (string | null)[] = [];
  const walk = (list: readonly PlanNode[], depth: number, parentId: string | null) => {
    for (const node of list) {
      if (depth === spec.level || isLeaf(node)) parents.push(parentId); // splitOutline 과 같은 순회 순서
      else {
        const id = `p${phases.length + 1}`;
        phases.push({ id, title: node.title, parentId });
        walk(node.children ?? [], depth + 1, id);
      }
    }
  };
  walk(nodes, 1, null);
  return { phases, units: units.map((u, i) => ({ ...u, parentId: parents[i] ?? null })) };
}
