"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { compileCalendar, fromDayNumber, toDayNumber } from "@planrail/schedule";
import { moveAction } from "../../actions";
import type { RunDto, ItemDto } from "../../../server/runs";

const DAY_W = 26;
const LANE_H = 24;
const WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"];

type Props = { runs: RunDto[]; labels: Record<string, string>; percentLabel: string };
type Drag = { runId: string; unitId: string; startX: number; dx: number };

/** 같은 날을 나눠 쓰는 항목이 겹쳐 보이지 않도록 줄(lane)을 나눈다. */
function assignLanes(items: ItemDto[]): number[] {
  const lastDue: number[] = [];
  return items.map((it) => {
    const s = toDayNumber(it.startDate);
    let lane = lastDue.findIndex((d) => d < s);
    if (lane === -1) lane = lastDue.length;
    lastDue[lane] = toDayNumber(it.dueDate);
    return lane;
  });
}

export function Timeline({ runs, labels, percentLabel }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(null);
  const [today, setToday] = useState<number | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const d = new Date();
    setToday(toDayNumber(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`));
  }, []);

  const { minDay, maxDay } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of runs) {
      for (const i of r.items) {
        lo = Math.min(lo, toDayNumber(i.startDate));
        hi = Math.max(hi, toDayNumber(i.dueDate));
      }
      lo = Math.min(lo, toDayNumber(r.startDate));
      hi = Math.max(hi, toDayNumber(r.endDate));
    }
    return { minDay: lo - 3, maxDay: hi + 10 };
  }, [runs]);

  if (runs.length === 0) return <p className="muted">{labels.timelineEmpty}</p>;

  const days = Array.from({ length: maxDay - minDay + 1 }, (_, k) => minDay + k);
  const x = (day: number) => (day - minDay) * DAY_W;

  const commit = (run: RunDto, item: ItemDto, newStartDate: string) =>
    startTransition(async () => {
      const res = await moveAction({ runId: run.runId, unitId: item.unitId, newStartDate });
      if (!res.ok) {
        setMessage({ kind: "error", text: labels[res.error] ?? labels.errInvalid ?? "" });
        return;
      }
      const titleOf = (id: string) => run.items.find((i) => i.unitId === id)?.title ?? id;
      const notes: string[] = [];
      if (res.overflow.length) notes.push(labels.overflowNote ?? "");
      if (res.conflicts.length) notes.push((labels.conflictNote ?? "").replace("{items}", res.conflicts.map((c) => `${titleOf(c.lockedId)} ↔ ${titleOf(c.itemId)}`).join(", ")));
      setMessage(notes.length ? { kind: "warn", text: notes.join(" ") } : null);
      router.refresh();
    });

  const onPointerDown = (e: React.PointerEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    if (item.done || item.locked || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = false;
    setDrag({ runId: run.runId, unitId: item.unitId, startX: e.clientX, dx: 0 });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    if (!drag || drag.runId !== run.runId || drag.unitId !== item.unitId) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) dragged.current = true;
    setDrag({ ...drag, dx });
  };
  const onPointerUp = (_e: React.PointerEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    if (!drag || drag.runId !== run.runId || drag.unitId !== item.unitId) return;
    const deltaDays = Math.round(drag.dx / DAY_W);
    setDrag(null);
    if (deltaDays === 0) return;
    commit(run, item, fromDayNumber(toDayNumber(item.startDate) + deltaDays));
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    if (item.done || item.locked || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const cal = compileCalendar({ workDays: run.workDays, holidays: run.holidays });
    commit(run, item, cal.addWorkdays(item.startDate, e.key === "ArrowRight" ? 1 : -1));
  };

  return (
    <div className="timeline" aria-busy={pending}>
      <p className="muted">{labels.moveHint}</p>
      {message && <p role="status" className={message.kind === "error" ? "error" : "notice"}>{message.text}</p>}
      <div className="tl-scroll">
        <div className="tl-inner" style={{ width: 220 + days.length * DAY_W }}>
          <div className="tl-row tl-head">
            <div className="tl-label" />
            <div className="tl-track" style={{ width: days.length * DAY_W }}>
              {days.map((d) => {
                const dow = (((d + 4) % 7) + 7) % 7;
                const date = fromDayNumber(d);
                return (
                  <div key={d} className={`tl-day${dow === 0 || dow === 6 ? " off" : ""}${date.endsWith("-01") ? " month" : ""}`} style={{ left: x(d), width: DAY_W }}>
                    <span>{date.endsWith("-01") ? `${Number(date.slice(5, 7))}/1` : Number(date.slice(8))}</span>
                    <small>{WEEKDAY[dow]}</small>
                  </div>
                );
              })}
            </div>
          </div>
          {runs.map((run) => {
            const lanes = assignLanes(run.items);
            const laneCount = Math.max(1, ...lanes.map((l) => l + 1));
            const endDay = toDayNumber(run.endDate);
            return (
              <div key={run.runId} className="tl-row" data-testid={`row-${run.targetName}`} data-run-id={run.runId}>
                <div className="tl-label">
                  <Link href={`/runs/${run.runId}`}><strong>{run.targetName}</strong></Link>
                  <small className="muted">{percentLabel.replace("0", String(run.percent))}</small>
                </div>
                <div className="tl-track" style={{ width: days.length * DAY_W, height: laneCount * LANE_H + 8 }}>
                  {today !== null && today >= minDay && today <= maxDay && <div className="tl-today" style={{ left: x(today) }} />}
                  <div className="tl-end" style={{ left: x(endDay + 1) }} title={`${labels.planEnd}: ${run.endDate}`} />
                  {run.items.map((item, idx) => {
                    const s = toDayNumber(item.startDate);
                    const d = toDayNumber(item.dueDate);
                    const isDragging = drag?.runId === run.runId && drag.unitId === item.unitId;
                    const shift = isDragging ? Math.round(drag.dx / DAY_W) * DAY_W : 0;
                    const movable = !item.done && !item.locked;
                    const over = d > endDay ? Math.max(s, endDay + 1) : null;
                    return (
                      <div
                        key={item.unitId}
                        className={`tl-bar${item.done ? " done" : ""}${item.locked ? " locked" : ""}${movable ? " movable" : ""}${isDragging ? " dragging" : ""}`}
                        style={{ left: x(s), width: (d - s + 1) * DAY_W - 2, top: 4 + (lanes[idx] ?? 0) * LANE_H, transform: `translateX(${shift}px)` }}
                        role="button"
                        tabIndex={movable ? 0 : -1}
                        aria-label={`${run.targetName}: ${item.title} ${item.startDate} → ${item.dueDate}${item.locked ? ` (${labels.locked})` : ""}${item.done ? ` (${labels.done})` : ""}`}
                        title={`${item.title}\n${item.startDate} → ${item.dueDate}`}
                        data-testid={`bar-${run.targetName}-${item.unitId}`}
                        data-unit-id={item.unitId}
                        data-start={item.startDate}
                        data-due={item.dueDate}
                        onPointerDown={(e) => onPointerDown(e, run, item)}
                        onPointerMove={(e) => onPointerMove(e, run, item)}
                        onPointerUp={(e) => onPointerUp(e, run, item)}
                        onPointerCancel={() => setDrag(null)}
                        onKeyDown={(e) => onKeyDown(e, run, item)}
                      >
                        {over !== null && <span className="tl-hatch" data-testid={`hatch-${run.targetName}-${item.unitId}`} style={{ left: (over - s) * DAY_W, width: (d - over + 1) * DAY_W - 2 }} />}
                        <span className="tl-title">{item.locked ? "🔒 " : ""}{item.title}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
