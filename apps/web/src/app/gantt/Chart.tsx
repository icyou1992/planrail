import type { HTMLAttributes, ReactNode } from "react";
import { fromDayNumber } from "@planrail/schedule";

/** 편집 화면과 공유 화면이 함께 쓰는 간트 그리기. 상태·이벤트는 부르는 쪽이 붙인다. */
export const ROW_H = 32;
const WEEKDAY = { en: ["S", "M", "T", "W", "T", "F", "S"], ko: ["일", "월", "화", "수", "목", "금", "토"] };

export type BarKind = "task" | "phase" | "milestone" | "project" | "mini";
export type ChartBar = {
  key: string;
  kind: BarKind;
  start: number;
  due: number;
  title: string;
  progress?: number;
  done?: boolean;
  locked?: boolean;
  baseline?: { start: number; due: number } | null;
  /** 프로젝트 종료일을 넘긴 부분을 빗금으로 */
  over?: number;
  attrs?: HTMLAttributes<HTMLDivElement> & { [data: `data-${string}`]: string | undefined };
  resizeId?: string;
  linkId?: string;
  /** 끄는 중의 미리보기(px) */
  shift?: number;
  widen?: number;
};
export type ChartRow = { key: string; testId?: string; className?: string; label: ReactNode; bars: ChartBar[]; holidays?: number[]; endDay?: number };
export type ChartLink = { key: string; testId?: string; from: string; to: string; bad: boolean; title: string; onClick?: () => void };

export function rangeOf(rows: ChartRow[], extra: number[] = []): { min: number; max: number } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rows) {
    for (const b of r.bars) {
      lo = Math.min(lo, b.start, b.baseline?.start ?? b.start);
      hi = Math.max(hi, b.due, b.baseline?.due ?? b.due);
    }
    if (r.endDay !== undefined) hi = Math.max(hi, r.endDay);
  }
  for (const d of extra) {
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  if (lo === Infinity) return { min: 0, max: 30 };
  return { min: lo - 3, max: Math.max(hi + 10, lo + 30) };
}

type Props = {
  rows: ChartRow[];
  links: ChartLink[];
  min: number;
  max: number;
  dayW: number;
  locale: "en" | "ko";
  today: number | null;
  head: ReactNode;
  endLabel: string;
  overlay?: ReactNode;
};

export function Chart({ rows, links, min, max, dayW, locale, today, head, endLabel, overlay }: Props) {
  const days = Array.from({ length: max - min + 1 }, (_, k) => min + k);
  const x = (day: number) => (day - min) * dayW;
  const width = days.length * dayW;
  const at = new Map<string, { row: number; bar: ChartBar }>();
  rows.forEach((r, row) => r.bars.forEach((bar) => at.set(bar.key, { row, bar })));
  const off = (d: number) => {
    const dow = (((d + 4) % 7) + 7) % 7;
    return { dow, weekend: dow === 0 || dow === 6 };
  };

  return (
    <div className="tl-inner" style={{ width: `calc(var(--tl-label) + ${width}px)` }}>
      <div className="tl-row tl-head">
        <div className="tl-label">{head}</div>
        <div className="tl-track" style={{ width }}>
          {days.map((d) => {
            const { dow, weekend } = off(d);
            const date = fromDayNumber(d);
            return (
              <div key={d} className={`tl-day${weekend ? " off" : ""}${dayW < 18 ? " narrow" : ""}`} style={{ left: x(d), width: dayW }}>
                {(date.endsWith("-01") || d === min) && <b className="tl-month">{date.slice(0, 7)}</b>}
                {(dayW >= 18 || (dow === 1 && dayW * 7 >= 18)) && <span>{Number(date.slice(8))}</span>}
                {dayW >= 18 && <small>{WEEKDAY[locale][dow]}</small>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="tl-body">
        {rows.map((row) => (
          <div key={row.key} className={`tl-row ${row.className ?? ""}`} data-testid={row.testId}>
            <div className="tl-label">{row.label}</div>
            <div className="tl-track" style={{ width }}>
              {(row.holidays ?? []).filter((d) => d >= min && d <= max).map((d) => <div key={d} className="tl-holiday" style={{ left: x(d), width: dayW }} />)}
              {today !== null && today >= min && today <= max && <div className="tl-today" style={{ left: x(today) }} />}
              {row.endDay !== undefined && <div className="tl-end" style={{ left: x(row.endDay + 1) }} title={`${endLabel}: ${fromDayNumber(row.endDay)}`} />}
              {row.bars.map((b) => {
                const milestone = b.kind === "milestone";
                const w = (b.due - b.start + 1) * dayW - 2;
                const barWidth = milestone ? 14 : Math.max(dayW - 2, w + (b.widen ?? 0));
                const left = milestone ? x(b.start) + dayW / 2 - 7 : x(b.start);
                return (
                  <div key={b.key} className="tl-slot">
                    {b.baseline && (
                      <div className="tl-baseline" data-testid="baseline" style={{ left: x(b.baseline.start), width: (b.baseline.due - b.baseline.start + 1) * dayW - 2 }} />
                    )}
                    <div
                      {...b.attrs}
                      className={`tl-bar ${b.kind}${b.done ? " done" : ""}${b.locked ? " locked" : ""} ${b.attrs?.className ?? ""}`}
                      data-bar-key={b.key}
                      title={b.title}
                      style={{ left, width: barWidth, transform: b.shift ? `translateX(${b.shift}px)` : undefined }}
                    >
                      {b.progress !== undefined && b.progress > 0 && b.progress < 100 && <span className="tl-progress" style={{ width: `${b.progress}%` }} />}
                      {b.over !== undefined && <span className="tl-hatch" data-testid="hatch" style={{ left: (b.over - b.start) * dayW, width: (b.due - b.over + 1) * dayW - 2 }} />}
                      {(b.kind === "task" || b.kind === "phase") && <span className="tl-title">{b.locked ? "🔒 " : ""}{b.title.split("\n")[0]}</span>}
                      {b.resizeId && <span className="tl-grip" data-testid={b.resizeId} />}
                    </div>
                    {b.linkId && <span className="tl-dot" data-testid={b.linkId} data-link-from={b.key} style={{ left: left + barWidth + (b.shift ?? 0) - 2 }} />}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        <svg className="tl-links" width={width} height={rows.length * ROW_H} aria-hidden={links.every((l) => !l.onClick)}>
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="#5b6478" /></marker>
            <marker id="arrow-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="#c0392b" /></marker>
          </defs>
          {links.map((l) => {
            const a = at.get(l.from);
            const b = at.get(l.to);
            if (!a || !b) return null;
            const x1 = a.bar.kind === "milestone" ? x(a.bar.start) + dayW / 2 + 7 : x(a.bar.due + 1) - 2;
            const x2 = b.bar.kind === "milestone" ? x(b.bar.start) + dayW / 2 - 7 : x(b.bar.start);
            const y1 = a.row * ROW_H + 14;
            const y2 = b.row * ROW_H + 14;
            const d = x2 - 6 >= x1 + 4 ? `M${x1} ${y1}H${x1 + 4}V${y2}H${x2}` : `M${x1} ${y1}H${x1 + 4}V${(y1 + y2) / 2}H${x2 - 8}V${y2}H${x2}`;
            return (
              <g key={l.key} className={`tl-link${l.bad ? " bad" : ""}`} data-testid={`link-${l.testId ?? l.key}`} data-bad={String(l.bad)}>
                <path d={d} markerEnd={`url(#${l.bad ? "arrow-bad" : "arrow"})`} />
                {l.onClick && <path className="hit" d={d} onClick={l.onClick}><title>{l.title}</title></path>}
              </g>
            );
          })}
        </svg>
        {overlay}
      </div>
    </div>
  );
}
