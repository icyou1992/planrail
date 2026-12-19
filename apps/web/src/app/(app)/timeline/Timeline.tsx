"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { compileCalendar, fromDayNumber, toDayNumber } from "@planrail/schedule";
import { moveAction, undoAction } from "../../actions";
import type { DateSnapshot, ItemDto, RunDto } from "../../../server/runs";
import { EditPanel } from "./EditPanel";

const LANE_H = 24;
const ZOOM = { day: 26, week: 9 } as const;
const WEEKDAY = { en: ["S", "M", "T", "W", "T", "F", "S"], ko: ["일", "월", "화", "수", "목", "금", "토"] };

type Props = { runs: RunDto[]; labels: Record<string, string>; locale: "en" | "ko" };
type Drag = { runId: string; unitId: string; kind: "move" | "resize"; startX: number; dx: number };
type Message = { kind: "ok" | "warn" | "error"; text: string; undo?: { runId: string; items: DateSnapshot } };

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

function todayNumber(): number {
  const d = new Date();
  return toDayNumber(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
}

export function Timeline({ runs, labels, locale }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [today, setToday] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [hideFinished, setHideFinished] = useState(false);
  const [zoom, setZoom] = useState<keyof typeof ZOOM>("day");
  const [following, setFollowing] = useState(true);
  const [editing, setEditing] = useState<{ runId: string; unitId: string } | null>(null);
  const dragged = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const dayW = ZOOM[zoom];

  useEffect(() => setToday(todayNumber()), []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return runs.filter(
      (r) => (!q || `${r.targetName} ${r.templateName}`.toLowerCase().includes(q)) && !(hideFinished && r.items.length > 0 && r.items.every((i) => i.done)),
    );
  }, [runs, query, hideFinished]);

  const { minDay, maxDay } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of shown) {
      for (const i of r.items) {
        lo = Math.min(lo, toDayNumber(i.startDate));
        hi = Math.max(hi, toDayNumber(i.dueDate));
      }
      lo = Math.min(lo, toDayNumber(r.startDate));
      hi = Math.max(hi, toDayNumber(r.endDate));
    }
    return shown.length ? { minDay: lo - 3, maxDay: hi + 10 } : { minDay: 0, maxDay: 0 };
  }, [shown]);

  if (runs.length === 0) return <p className="muted">{labels.timelineEmpty}</p>;

  const days = Array.from({ length: maxDay - minDay + 1 }, (_, k) => minDay + k);
  const x = (day: number) => (day - minDay) * dayW;

  const scrollToToday = () => {
    if (today === null || !scroller.current) return;
    const clamped = Math.min(maxDay, Math.max(minDay, today));
    scroller.current.scrollLeft = Math.max(0, x(clamped) - 3 * dayW);
  };

  const commit = (run: RunDto, item: ItemDto, kind: "move" | "resize", date: string) =>
    startTransition(async () => {
      const res = await moveAction({ runId: run.runId, unitId: item.unitId, kind, date, following });
      if (!res.ok) {
        setMessage({ kind: "error", text: labels[res.error] ?? labels.errInvalid ?? "" });
        return;
      }
      if (!res.moved) return;
      const titleOf = (id: string) => run.items.find((i) => i.unitId === id)?.title ?? id;
      const notes: string[] = [];
      if (res.overflow.length) notes.push(labels.overflowNote ?? "");
      if (res.conflicts.length) notes.push((labels.conflictNote ?? "").replace("{items}", res.conflicts.map((c) => `${titleOf(c.lockedId)} ↔ ${titleOf(c.itemId)}`).join(", ")));
      setMessage({ kind: notes.length ? "warn" : "ok", text: [labels.moved, ...notes].join(" "), undo: { runId: run.runId, items: res.previous } });
      router.refresh();
    });

  const undo = (u: NonNullable<Message["undo"]>) =>
    startTransition(async () => {
      const res = await undoAction(u);
      setMessage(res.ok ? null : { kind: "error", text: labels[res.error] ?? labels.errInvalid ?? "" });
      router.refresh();
    });

  const onPointerDown = (e: React.PointerEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    dragged.current = false;
    if (pending) return; // 앞선 이동이 반영되기 전의 낡은 날짜로 또 옮기지 않는다
    // 터치는 화면을 넘기는 데 쓴다. 휴대폰에서는 눌러서 편집 창으로 바꾼다(실수로 일정이 밀리지 않게).
    if (item.done || item.locked || e.button !== 0 || e.pointerType === "touch") return;
    const kind = (e.target as HTMLElement).classList.contains("tl-grip") ? "resize" : "move";
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ runId: run.runId, unitId: item.unitId, kind, startX: e.clientX, dx: 0 });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    if (!drag || drag.runId !== run.runId || drag.unitId !== item.unitId) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) dragged.current = true;
    setDrag({ ...drag, dx });
  };
  const onPointerUp = (run: RunDto, item: ItemDto) => {
    if (!drag || drag.runId !== run.runId || drag.unitId !== item.unitId) return;
    const deltaDays = Math.round(drag.dx / dayW);
    const kind = drag.kind;
    setDrag(null);
    if (deltaDays === 0) return;
    commit(run, item, kind, fromDayNumber(toDayNumber(kind === "move" ? item.startDate : item.dueDate) + deltaDays));
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>, run: RunDto, item: ItemDto) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setEditing({ runId: run.runId, unitId: item.unitId });
      return;
    }
    if (pending || item.done || item.locked || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const cal = compileCalendar({ workDays: run.workDays, holidays: run.holidays });
    commit(run, item, "move", cal.addWorkdays(item.startDate, e.key === "ArrowRight" ? 1 : -1));
  };

  const editRun = editing ? runs.find((r) => r.runId === editing.runId) : undefined;
  const editItem = editRun?.items.find((i) => i.unitId === editing?.unitId);

  return (
    <div className="timeline" aria-busy={pending}>
      <div className="toolbar">
        <input type="search" aria-label={labels.search} placeholder={labels.search} value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="inline"><input type="checkbox" checked={hideFinished} onChange={(e) => setHideFinished(e.target.checked)} /> {labels.hideFinished}</label>
        <label className="inline"><input type="checkbox" checked={following} onChange={(e) => setFollowing(e.target.checked)} /> {labels.following}</label>
        <span className="spacer" />
        <button type="button" className={zoom === "day" ? "" : "secondary"} aria-pressed={zoom === "day"} onClick={() => setZoom("day")}>{labels.zoomDay}</button>
        <button type="button" className={zoom === "week" ? "" : "secondary"} aria-pressed={zoom === "week"} onClick={() => setZoom("week")}>{labels.zoomWeek}</button>
        <button type="button" className="secondary" onClick={scrollToToday}>{labels.today}</button>
      </div>
      <p className="muted">{labels.moveHint}</p>
      {message && (
        <p role="status" className={message.kind === "error" ? "error" : "notice"}>
          {message.text}{" "}
          {message.undo && <button type="button" className="link" disabled={pending} onClick={() => undo(message.undo!)}>{labels.undo}</button>}
        </p>
      )}
      {shown.length === 0 ? <p className="muted">{labels.noMatch}</p> : (
        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" style={{ width: `calc(var(--tl-label) + ${days.length * dayW}px)` }}>
            <div className="tl-row tl-head">
              <div className="tl-label" />
              <div className="tl-track" style={{ width: days.length * dayW }}>
                {days.map((d) => {
                  const dow = (((d + 4) % 7) + 7) % 7;
                  const date = fromDayNumber(d);
                  const first = date.endsWith("-01") || d === minDay;
                  return (
                    <div key={d} className={`tl-day${dow === 0 || dow === 6 ? " off" : ""}`} style={{ left: x(d), width: dayW }}>
                      {first && <b className="tl-month">{date.slice(0, 7)}</b>}
                      {(zoom === "day" || dow === 1) && <span>{Number(date.slice(8))}</span>}
                      {zoom === "day" && <small>{WEEKDAY[locale][dow]}</small>}
                    </div>
                  );
                })}
              </div>
            </div>
            {shown.map((run) => {
              const lanes = assignLanes(run.items);
              const laneCount = Math.max(1, ...lanes.map((l) => l + 1));
              const endDay = toDayNumber(run.endDate);
              const holidays = new Set(run.holidays.map(toDayNumber));
              return (
                <div key={run.runId} className="tl-row" data-testid={`row-${run.targetName}`} data-run-id={run.runId}>
                  <div className="tl-label">
                    <Link href={`/runs/${run.runId}`}><strong>{run.targetName}</strong></Link>
                    <small className="muted">{run.templateName} · {(labels.percentDone ?? "").replace("{n}", String(run.percent))}</small>
                  </div>
                  <div className="tl-track" style={{ width: days.length * dayW, height: laneCount * LANE_H + 8 }}>
                    {days.filter((d) => holidays.has(d)).map((d) => <div key={d} className="tl-holiday" style={{ left: x(d), width: dayW }} />)}
                    {today !== null && today >= minDay && today <= maxDay && <div className="tl-today" style={{ left: x(today) }} />}
                    <div className="tl-end" style={{ left: x(endDay + 1) }} title={`${labels.planEnd}: ${run.endDate}`} />
                    {run.items.map((item, idx) => {
                      const s = toDayNumber(item.startDate);
                      const d = toDayNumber(item.dueDate);
                      const active = drag?.runId === run.runId && drag.unitId === item.unitId ? drag : null;
                      const snap = active ? Math.round(active.dx / dayW) * dayW : 0;
                      const movable = !item.done && !item.locked;
                      const over = d > endDay ? Math.max(s, endDay + 1) : null;
                      const width = (d - s + 1) * dayW - 2;
                      return (
                        <div
                          key={item.unitId}
                          className={`tl-bar${item.done ? " done" : ""}${item.locked ? " locked" : ""}${movable ? " movable" : ""}${active ? " dragging" : ""}`}
                          style={{
                            left: x(s),
                            width: active?.kind === "resize" ? Math.max(dayW - 2, width + snap) : width,
                            top: 4 + (lanes[idx] ?? 0) * LANE_H,
                            transform: active?.kind === "move" ? `translateX(${snap}px)` : undefined,
                          }}
                          role="button"
                          tabIndex={0}
                          aria-label={`${run.targetName}: ${item.title} ${item.startDate} → ${item.dueDate}${item.locked ? ` (${labels.locked})` : ""}${item.done ? ` (${labels.done})` : ""}`}
                          title={`${item.title}\n${item.startDate} → ${item.dueDate}`}
                          data-testid={`bar-${run.targetName}-${item.unitId}`}
                          data-unit-id={item.unitId}
                          data-start={item.startDate}
                          data-due={item.dueDate}
                          onPointerDown={(e) => onPointerDown(e, run, item)}
                          onPointerMove={(e) => onPointerMove(e, run, item)}
                          onPointerUp={() => onPointerUp(run, item)}
                          onPointerCancel={() => setDrag(null)}
                          onClick={() => { if (!dragged.current) setEditing({ runId: run.runId, unitId: item.unitId }); dragged.current = false; }}
                          onKeyDown={(e) => onKeyDown(e, run, item)}
                        >
                          {over !== null && <span className="tl-hatch" data-testid={`hatch-${run.targetName}-${item.unitId}`} style={{ left: (over - s) * dayW, width: (d - over + 1) * dayW - 2 }} />}
                          <span className="tl-title">{item.locked ? "🔒 " : ""}{item.title}</span>
                          {movable && <span className="tl-grip" data-testid={`grip-${run.targetName}-${item.unitId}`} />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {editing && editRun && editItem && (
        <EditPanel
          key={`${editing.runId}:${editing.unitId}`}
          runId={editRun.runId}
          runName={`${editRun.targetName} · ${editRun.templateName}`}
          item={editItem}
          labels={labels}
          onClose={() => { setEditing(null); setMessage(null); router.refresh(); }}
        />
      )}
    </div>
  );
}
