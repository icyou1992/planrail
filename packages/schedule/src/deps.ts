import { compileCalendar, type WorkCalendar } from "./calendar.ts";
import { toDayNumber } from "./date.ts";
import { PlanError } from "./errors.ts";

/** 완료-시작(FS) 연결. lag 0 = 앞 작업 마감 다음 근무일부터, -1 = 같은 날부터. */
export type Link = { from: string; to: string; lag: number };
export type LinkedItem = { id: string; startDate: string; dueDate: string; fixed: boolean; milestone: boolean };
export type Violation = { from: string; to: string };
export type CascadeResult = { items: LinkedItem[]; violations: Violation[] };

export const MIN_LAG = -1;
export const MAX_LAG = 365;

/** from → to 연결을 더하면 순환이 생기는가. */
export function createsCycle(links: readonly Link[], from: string, to: string): boolean {
  if (from === to) return true;
  const next = new Map<string, string[]>();
  for (const l of links) next.set(l.from, [...(next.get(l.from) ?? []), l.to]);
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length > 0) {
    const at = stack.pop() as string;
    if (at === from) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    stack.push(...(next.get(at) ?? []));
  }
  return false;
}

/**
 * changed 에서 연결을 따라 닿는 후속을 «뒤로만» 민다. 근무일 길이는 유지한다.
 * 고정(fixed) 항목은 안 움직이고, 지켜지지 않는 연결은 violations 로 돌려준다.
 * 닿지 않는 항목은 이미 어긋나 있어도 건드리지 않는다.
 */
export function cascade(items: readonly LinkedItem[], links: readonly Link[], calendar: WorkCalendar, changed: readonly string[]): CascadeResult {
  const cal = compileCalendar(calendar);
  const byId = new Map(items.map((i) => [i.id, { ...i }]));
  const live = links.filter((l) => byId.has(l.from) && byId.has(l.to));

  const reach = new Set<string>(changed.filter((id) => byId.has(id)));
  const queue = [...reach];
  while (queue.length > 0) {
    const at = queue.pop() as string;
    for (const l of live) {
      if (l.from !== at || reach.has(l.to)) continue;
      reach.add(l.to);
      queue.push(l.to);
    }
  }

  // 위상 순서(Kahn). 순환은 만들 때 막지만, 있으면 조용히 건너뛰지 않고 알린다.
  const waiting = new Map<string, number>(items.map((i) => [i.id, 0]));
  for (const l of live) waiting.set(l.to, (waiting.get(l.to) as number) + 1);
  const ready = items.map((i) => i.id).filter((id) => waiting.get(id) === 0);
  let visited = 0;
  const violations: Violation[] = [];
  while (ready.length > 0) {
    const id = ready.shift() as string;
    visited += 1;
    const item = byId.get(id) as LinkedItem;
    if (reach.has(id)) {
      let required: string | null = null;
      for (const l of live) {
        if (l.to !== id) continue;
        const pred = byId.get(l.from) as LinkedItem;
        const gap = 1 + l.lag;
        const at = gap <= 0 ? cal.rollForward(pred.dueDate) : cal.addWorkdays(pred.dueDate, gap);
        if (toDayNumber(item.startDate) >= toDayNumber(at)) continue;
        if (item.fixed) violations.push({ from: l.from, to: id });
        else if (required === null || toDayNumber(at) > toDayNumber(required)) required = at;
      }
      if (required !== null) {
        const length = Math.max(1, cal.countWorkdays(item.startDate, item.dueDate));
        item.startDate = required;
        item.dueDate = item.milestone ? required : cal.nthWorkday(required, length);
      }
    }
    for (const l of live) {
      if (l.from !== id) continue;
      waiting.set(l.to, (waiting.get(l.to) as number) - 1);
      if (waiting.get(l.to) === 0) ready.push(l.to);
    }
  }
  if (visited !== items.length) throw new PlanError("invalid_option", "dependency cycle");
  return { items: items.map((i) => byId.get(i.id) as LinkedItem), violations };
}

/** 지금 날짜로 지켜지지 않는 연결. 화면의 빨간 화살표와 알림이 같은 판정을 쓴다. */
export function violated(items: readonly { id: string; startDate: string; dueDate: string }[], links: readonly Link[], calendar: WorkCalendar): Violation[] {
  const cal = compileCalendar(calendar);
  const byId = new Map(items.map((i) => [i.id, i]));
  return links.flatMap((l) => {
    const from = byId.get(l.from);
    const to = byId.get(l.to);
    if (!from || !to) return [];
    const gap = 1 + l.lag;
    const required = gap <= 0 ? cal.rollForward(from.dueDate) : cal.addWorkdays(from.dueDate, gap);
    // 쉬는 날에 일부러 고정한 날짜(토요일 시험 등)는 같은 날이면 지켜진 것으로 본다.
    const ok = toDayNumber(to.startDate) >= toDayNumber(gap <= 0 ? from.dueDate : required);
    return ok ? [] : [{ from: l.from, to: l.to }];
  });
}
