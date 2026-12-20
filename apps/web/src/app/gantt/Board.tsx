"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { compileCalendar, fromDayNumber, toDayNumber, violated } from "@planrail/schedule";
import type { Messages } from "../../lib/messages";
import { buildTree, hasOpenWork, type Node } from "../../lib/tree";
import type { DateSnapshot, RunDto } from "../../server/runs";
import { linkAction, moveAction, undoAction, unlinkAction, type MoveState } from "../actions";
import { ApplyDialog, type TemplateOption } from "./ApplyDialog";
import { Chart, ROW_H, rangeOf, type ChartBar, type ChartLink, type ChartRow } from "./Chart";
import { Panel, type PanelTarget } from "./Panel";
import { HowTo } from "./Help";
import { Legend } from "./Legend";

const ZOOM = { day: 26, week: 12 } as const;
const COLLAPSE_AT = 6;
const WEEKS_OVER_DAYS = 42; // 이보다 긴 일정은 하루 폭으로는 한 화면에 안 들어온다

type Props = {
  runs: RunDto[];
  templates: TemplateOption[];
  projects: { id: string; name: string }[];
  labels: Messages;
  locale: "en" | "ko";
  focus?: string;
  applied?: string;
};
type Drag = { key: string; runId: string; unitId?: string; kind: "move" | "resize" | "link"; startDay: number; dueDay: number; startX: number; startY: number; dx: number; dy: number };
type Message = { kind: "ok" | "warn" | "error"; text: string; undo?: { runId: string; items: DateSnapshot; link?: { from: string; to: string } } };

function todayNumber(): number {
  const d = new Date();
  return toDayNumber(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
}

export function Board({ runs, templates, projects, labels, locale, focus, applied }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [today, setToday] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [hideFinished, setHideFinished] = useState(false);
  const [showBaseline, setShowBaseline] = useState(true);
  const [zoom, setZoom] = useState<keyof typeof ZOOM>(() => {
    const days = runs.flatMap((r) => [toDayNumber(r.startDate), toDayNumber(r.endDate)]);
    return days.length && Math.max(...days) - Math.min(...days) > WEEKS_OVER_DAYS ? "week" : "day";
  });
  const [moreOptions, setMoreOptions] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(focus ? runs.filter((r) => r.runId !== focus).map((r) => r.runId) : runs.length >= COLLAPSE_AT ? runs.map((r) => r.runId) : []),
  );
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [applying, setApplying] = useState(false);
  const dragged = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const dayW = ZOOM[zoom];

  useEffect(() => setToday(todayNumber()), []);
  useEffect(() => setApplying(false), [applied]); // 적용이 끝나면 새 주소로 돌아온다
  useEffect(() => {
    if (focus) document.querySelector(`[data-run="${focus}"]`)?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [focus]);

  const toggle = (key: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const collapseAll = () => setCollapsed(new Set(runs.map((r) => r.runId)));

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      runs.filter(
        (r) =>
          (!q || `${r.targetName} ${r.templateName}`.toLowerCase().includes(q) || r.items.some((i) => i.title.toLowerCase().includes(q))) &&
          !(hideFinished && r.percent === 100),
      ),
    [runs, q, hideFinished],
  );

  const commit = (runId: string, request: () => Promise<MoveState>, link?: { from: string; to: string }, movedId?: string) =>
    startTransition(async () => {
      const res = await request();
      report(runId, res, link, movedId);
      router.refresh();
    });

  function report(runId: string, res: MoveState, link?: { from: string; to: string }, movedId?: string) {
    if (!res.ok) return setMessage({ kind: "error", text: labels[res.error] });
    if (!res.moved && !link) return;
    const run = runs.find((r) => r.runId === runId);
    const titleOf = (id: string) => run?.items.find((i) => i.unitId === id)?.title ?? id;
    const notes: string[] = [];
    const movedText = () => {
      const name = movedId ? run?.items.find((i) => i.unitId === movedId)?.title : run?.targetName;
      const others = res.previous.filter((x) => x.unitId !== movedId && run?.items.some((i) => i.unitId === x.unitId && i.kind !== "phase")).length;
      const head = name ? labels.movedNamed.replace("{name}", name) : labels.moved;
      return others > 0 && movedId ? `${head} ${labels.movedOthers.replace("{n}", String(others))}` : head;
    };
    if (res.overflow.length) notes.push(labels.overflowNote);
    if (res.conflicts.length) notes.push(labels.conflictNote.replace("{items}", res.conflicts.map((c) => `${titleOf(c.from)} → ${titleOf(c.to)}`).join(", ")));
    setMessage({
      kind: notes.length ? "warn" : "ok",
      text: [link ? labels.linked : movedText(), ...notes].join(" "),
      undo: res.previous.length || link ? { runId, items: res.previous, link } : undefined,
    });
  }

  const undo = (u: NonNullable<Message["undo"]>) =>
    startTransition(async () => {
      let res = u.link ? await unlinkAction({ runId: u.runId, ...u.link }) : ({ ok: true } as const);
      if (res.ok && u.items.length) res = await undoAction({ runId: u.runId, items: u.items });
      setMessage(res.ok ? null : { kind: "error", text: labels[res.error] });
      router.refresh();
    });

  /* ── 포인터: 옮기기 · 마감 끌기 · 연결 긋기 ── */
  const begin = (e: React.PointerEvent<HTMLElement>, d: Omit<Drag, "startX" | "startY" | "dx" | "dy">) => {
    dragged.current = false;
    // 터치는 화면을 넘기는 데 쓴다. 휴대폰에서는 눌러서 편집 창으로 바꾼다(실수로 일정이 밀리지 않게).
    if (pending || e.button !== 0 || e.pointerType === "touch") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ ...d, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragged.current = true;
    setDrag({ ...drag, dx, dy });
  };
  const end = (e: React.PointerEvent) => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (d.kind === "link") {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-bar-key]")?.dataset.barKey;
      const [runId, to] = (target ?? "").split(":");
      if (runId === d.runId && to && to !== d.unitId) commit(runId, () => linkAction({ runId, from: d.unitId!, to }), { from: d.unitId!, to });
      return;
    }
    const delta = Math.round(d.dx / dayW);
    if (delta === 0) return;
    const date = fromDayNumber((d.kind === "move" ? d.startDay : d.dueDay) + delta);
    commit(d.runId, () => moveAction({ runId: d.runId, unitId: d.unitId, kind: d.kind === "resize" ? "resize" : "move", date }), undefined, d.unitId);
  };

  const keys = (e: React.KeyboardEvent, run: RunDto, unitId: string | undefined, node: { startDate: string; dueDate: string }, movable: boolean, resizable: boolean) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (unitId) setPanel({ runId: run.runId, unitId });
      else toggle(run.runId);
      return;
    }
    if (pending || !movable || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const cal = compileCalendar({ workDays: run.workDays, holidays: run.holidays });
    const resize = e.shiftKey && resizable;
    const date = cal.addWorkdays(resize ? node.dueDate : node.startDate, step);
    commit(run.runId, () => moveAction({ runId: run.runId, unitId, kind: resize ? "resize" : "move", date }), undefined, unitId);
  };

  /* ── 행 만들기 ── */
  const rows: ChartRow[] = [];
  const links: ChartLink[] = [];
  const seen = new Set(["legWork", "legGroup", "legToday", "legEnd"]); // 범례는 화면에 있는 기호만
  if (showBaseline) seen.add("legBaseline");
  for (const run of shown) {
    const tree = buildTree(run.items);
    const leaves = tree.filter((n) => n.kind !== "phase");
    const endDay = toDayNumber(run.endDate);
    for (const i of run.items) {
      if (i.kind === "milestone") seen.add("legMilestone");
      if (i.done) seen.add("legDone");
      if (i.locked) seen.add("legLocked");
      if (i.kind !== "phase" && !i.done && toDayNumber(i.dueDate) > endDay) seen.add("legOver");
      if (i.baselineDue && i.baselineDue !== i.dueDate) seen.add("legSlip");
    }
    const holidays = run.holidays.map(toDayNumber);
    const open = q ? true : !collapsed.has(run.runId); // 검색 중에는 찾은 것이 보이게 편다
    const span = leaves.length
      ? { startDate: fromDayNumber(Math.min(...leaves.map((l) => toDayNumber(l.startDate)))), dueDate: fromDayNumber(Math.max(...leaves.map((l) => toDayNumber(l.dueDate)))) }
      : { startDate: run.startDate, dueDate: run.endDate };
    const movingRun = drag?.kind === "move" && drag.runId === run.runId ? drag : null;
    const movingPhase = movingRun?.unitId ? tree.find((n) => n.unitId === movingRun.unitId && n.kind === "phase") : undefined;
    const inMovingPhase = new Set<string>();
    if (movingPhase) {
      let at = tree.indexOf(movingPhase) + 1;
      while (at < tree.length && tree[at]!.depth > movingPhase.depth) inMovingPhase.add(tree[at++]!.unitId);
    }
    const shiftFor = (n: Node | null) => {
      if (!movingRun) return 0;
      const snap = Math.round(movingRun.dx / dayW) * dayW;
      if (!movingRun.unitId) return n && (n.done || n.locked) ? 0 : snap;
      if (!n) return 0;
      if (n.unitId === movingRun.unitId) return snap;
      return inMovingPhase.has(n.unitId) && !n.done && !n.locked ? snap : 0;
    };
    const over = (due: string, start: string) => (toDayNumber(due) > endDay ? Math.max(toDayNumber(start), endDay + 1) : undefined);

    const projectKey = `${run.runId}:`;
    const projectBar: ChartBar = {
      key: projectKey,
      kind: "project",
      start: toDayNumber(span.startDate),
      due: toDayNumber(span.dueDate),
      title: `${run.targetName}\n${span.startDate} → ${span.dueDate}`,
      progress: run.percent,
      done: run.percent === 100,
      over: run.percent === 100 ? undefined : toDayNumber(span.dueDate) > endDay ? Math.max(toDayNumber(span.startDate), endDay + 1) : undefined,
      shift: shiftFor(null),
      attrs: {
        role: "button",
        tabIndex: 0,
        className: "movable",
        "aria-label": `${run.targetName}: ${span.startDate} → ${span.dueDate}`,
        "data-testid": `bar-${run.targetName}`,
        "data-start": span.startDate,
        "data-due": span.dueDate,
        onPointerDown: (e) => begin(e, { key: projectKey, runId: run.runId, kind: "move", startDay: toDayNumber(span.startDate), dueDay: toDayNumber(span.dueDate) }),
        onPointerMove: move,
        onPointerUp: end,
        onPointerCancel: () => setDrag(null),
        onClick: () => { if (!dragged.current) toggle(run.runId); dragged.current = false; },
        onKeyDown: (e) => keys(e, run, undefined, span, true, false),
      },
    };
    const minis: ChartBar[] = open ? [] : leaves.map((l) => ({
      key: `mini:${run.runId}:${l.unitId}`, kind: "mini", start: toDayNumber(l.startDate), due: toDayNumber(l.dueDate), title: l.title, done: l.done, shift: shiftFor(l as Node),
    }));
    rows.push({
      key: projectKey,
      testId: `row-${run.targetName}`,
      className: `project${open ? "" : " closed"}`,
      holidays,
      endDay,
      bars: [projectBar, ...minis],
      label: (
        <div className="tl-cells" data-run={run.runId}>
          <span className="tl-name">
            <button type="button" className="tl-toggle" aria-expanded={open} aria-label={`${labels.toggle}: ${run.targetName}`} onClick={() => toggle(run.runId)}>{open ? "▾" : "▸"}</button>
            <Link href={`/runs/${run.runId}`} title={run.templateName}><strong>{run.targetName}</strong></Link>
            <Link className="tl-share" href={`/runs/${run.runId}`} title={labels.tipShare}>{labels.shareShort}</Link>
            <button type="button" className="tl-add" aria-label={`${labels.addWorkPackage}: ${run.targetName}`} onClick={() => setPanel({ runId: run.runId, add: {} })}>+</button>
          </span>
          <span className="tl-col">{span.startDate.slice(5)}</span>
          {toDayNumber(span.dueDate) > endDay
            ? <span className="tl-col error" title={labels.pastFinish.replace("{date}", run.endDate)}>{span.dueDate.slice(5)}</span>
            : <span className="tl-col">{span.dueDate.slice(5)}</span>}
          <span className="tl-col">{run.percent}%</span>
        </div>
      ),
    });
    if (!open) continue;

    const cal = compileCalendar({ workDays: run.workDays, holidays: run.holidays });
    let hiddenBelow = Infinity;
    for (const n of tree) {
      if (n.depth > hiddenBelow) continue;
      hiddenBelow = Infinity;
      const phase = n.kind === "phase";
      const foldKey = `${run.runId}:${n.unitId}`;
      const folded = phase && !q && collapsed.has(foldKey);
      if (folded) hiddenBelow = n.depth;
      const key = foldKey;
      const movable = phase ? hasOpenWork(run.items, n.unitId) : !n.done && !n.locked;
      const resizable = n.kind === "task" && movable;
      const slip = n.baselineDue && n.baselineDue !== n.dueDate ? cal.workdaysBetween(n.baselineDue, n.dueDate) : 0;
      const slipText = slip === 0 ? "" : `${slip > 0 ? "+" : ""}${slip}${labels.dayUnit}`;
      const me = drag?.key === key ? drag : null;
      const bar: ChartBar = {
        key,
        kind: n.kind,
        start: toDayNumber(n.startDate),
        due: toDayNumber(n.dueDate),
        title: `${n.title}\n${n.startDate} → ${n.dueDate}${slipText ? `\n${labels.slip} ${slipText}` : ""}`,
        progress: n.progress,
        done: n.done,
        locked: n.locked,
        baseline: showBaseline && n.baselineDue ? { start: toDayNumber(n.baselineStart), due: toDayNumber(n.baselineDue) } : null,
        over: n.done ? undefined : over(n.dueDate, n.startDate),
        shift: shiftFor(n),
        widen: me?.kind === "resize" ? Math.round(me.dx / dayW) * dayW : 0,
        resizeId: resizable ? `grip-${run.targetName}-${n.unitId}` : undefined,
        linkId: phase ? undefined : `dot-${run.targetName}-${n.unitId}`,
        attrs: {
          role: "button",
          tabIndex: 0,
          className: `${movable ? "movable" : ""}${me ? " dragging" : ""}`,
          "aria-label": `${run.targetName}: ${n.title} ${n.startDate} → ${n.dueDate}${n.locked ? ` (${labels.locked})` : ""}${n.done ? ` (${labels.done})` : ""}${slipText ? ` (${labels.slip} ${slipText})` : ""}`,
          "data-testid": `bar-${run.targetName}-${n.unitId}`,
          "data-start": n.startDate,
          "data-due": n.dueDate,
          onPointerDown: (e) => {
            if (!movable) return void (dragged.current = false);
            const grip = (e.target as HTMLElement).classList.contains("tl-grip");
            begin(e, { key, runId: run.runId, unitId: n.unitId, kind: grip ? "resize" : "move", startDay: toDayNumber(n.startDate), dueDay: toDayNumber(n.dueDate) });
          },
          onPointerMove: move,
          onPointerUp: end,
          onPointerCancel: () => setDrag(null),
          onClick: () => { if (!dragged.current) setPanel({ runId: run.runId, unitId: n.unitId }); dragged.current = false; },
          onKeyDown: (e) => keys(e, run, n.unitId, n, movable, resizable),
        },
      };
      rows.push({
        key,
        testId: `item-${run.targetName}-${n.unitId}`,
        className: panel && "unitId" in panel && panel.runId === run.runId && panel.unitId === n.unitId ? `${n.kind} selected` : n.kind,
        holidays,
        endDay,
        bars: [bar],
        label: (
          <div className="tl-cells">
            <span className="tl-name" style={{ paddingLeft: (n.depth + 1) * 14 }}>
              {phase ? (
                <button type="button" className="tl-toggle" aria-expanded={!folded} aria-label={`${labels.toggle}: ${n.title}`} onClick={() => toggle(foldKey)}>{folded ? "▸" : "▾"}</button>
              ) : <span className="tl-toggle">{n.kind === "milestone" ? "◆" : ""}</span>}
              <button type="button" className="tl-text" onClick={() => setPanel({ runId: run.runId, unitId: n.unitId })}>{n.title}</button>
              {slipText && <small className={slip > 0 ? "error" : "muted"} data-testid="slip">{slipText}</small>}
              <button type="button" className="tl-add" aria-label={`${labels.addWorkPackage}: ${n.title}`} onClick={() => setPanel({ runId: run.runId, add: phase ? { parentId: n.unitId } : { afterUnitId: n.unitId } })}>+</button>
            </span>
            <span className="tl-col">{n.startDate.slice(5)}</span>
            <span className="tl-col">{n.dueDate.slice(5)}</span>
            <span className="tl-col">{n.kind === "milestone" ? (n.done ? "✓" : "") : `${n.progress}%`}</span>
          </div>
        ),
      });
    }

    const bad = new Set(violated(leaves.map((l) => ({ id: l.unitId, startDate: l.startDate, dueDate: l.dueDate })), run.links, { workDays: run.workDays, holidays: run.holidays }).map((v) => `${v.from}>${v.to}`));
    const titleOf = (id: string) => run.items.find((i) => i.unitId === id)?.title ?? id;
    for (const l of run.links) {
      if (bad.has(`${l.from}>${l.to}`)) seen.add("legBad");
      links.push({
        key: `${run.runId}-${l.from}-${l.to}`,
        testId: `${run.targetName}-${l.from}-${l.to}`,
        from: `${run.runId}:${l.from}`,
        to: `${run.runId}:${l.to}`,
        bad: bad.has(`${l.from}>${l.to}`),
        title: `${titleOf(l.from)} → ${titleOf(l.to)}`,
        onClick: () => {
          if (!window.confirm(labels.confirmUnlink.replace("{link}", `${titleOf(l.from)} → ${titleOf(l.to)}`))) return;
          startTransition(async () => {
            const res = await unlinkAction({ runId: run.runId, from: l.from, to: l.to });
            if (!res.ok) setMessage({ kind: "error", text: labels[res.error] });
            router.refresh();
          });
        },
      });
    }
  }

  const { min, max } = rangeOf(rows, today !== null && rows.length ? [today] : []);
  const scrollToToday = () => {
    if (today !== null && scroller.current) scroller.current.scrollLeft = Math.max(0, (today - min - 3) * dayW);
  };

  // 연결을 긋는 동안의 임시 선
  let ghost = null;
  if (drag?.kind === "link") {
    const index = rows.findIndex((r) => r.bars.some((b) => b.key === drag.key));
    const x1 = (drag.dueDay + 1 - min) * dayW;
    const y1 = index * ROW_H + 14;
    ghost = (
      <svg className="tl-ghost" width={(max - min + 1) * dayW} height={rows.length * ROW_H}>
        <line x1={x1} y1={y1} x2={x1 + drag.dx} y2={y1 + drag.dy} />
      </svg>
    );
  }

  const panelRun = panel ? runs.find((r) => r.runId === panel.runId) : undefined;
  const panelAlive = panel && panelRun && ("add" in panel || panelRun.items.some((i) => i.unitId === panel.unitId));

  return (
    <div className="timeline" aria-busy={pending}>
      {runs.length > 0 && (
        <div className={`toolbar${moreOptions ? " open" : ""}`}>
          <button type="button" title={labels.tipApply} onClick={() => { setPanel(null); setApplying(true); }}>{labels.assign}</button>
          <input type="search" aria-label={labels.search} placeholder={labels.search} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" className="secondary phone-only" aria-expanded={moreOptions} onClick={() => setMoreOptions((v) => !v)}>{labels.viewOptions}</button>
          <span className="extra">
            <button type="button" className="link" onClick={() => setCollapsed(new Set())}>{labels.expandAll}</button>
            <button type="button" className="link" onClick={collapseAll}>{labels.collapseAll}</button>
            <label className="inline" title={labels.tipHide}><input type="checkbox" checked={hideFinished} onChange={(e) => setHideFinished(e.target.checked)} /> {labels.hideFinished}</label>
            <label className="inline" title={labels.tipBaseline}><input type="checkbox" checked={showBaseline} onChange={(e) => setShowBaseline(e.target.checked)} /> {labels.showBaseline}</label>
          </span>
          <span className="spacer" />
          <button type="button" className={zoom === "day" ? "" : "secondary"} title={labels.tipZoom} aria-pressed={zoom === "day"} onClick={() => setZoom("day")}>{labels.zoomDay}</button>
          <button type="button" className={zoom === "week" ? "" : "secondary"} title={labels.tipZoom} aria-pressed={zoom === "week"} onClick={() => setZoom("week")}>{labels.zoomWeek}</button>
          <button type="button" className="secondary" title={labels.tipToday} onClick={scrollToToday}>{labels.today}</button>
        </div>
      )}
      {runs.length > 0 && <HowTo labels={labels} />}
      {runs.length > 0 && <Legend labels={labels} only={[...seen]} />}
      {message && (
        <p role="status" className={message.kind === "error" ? "error" : "notice"}>
          {message.text}{" "}
          {message.undo && <button type="button" className="link" disabled={pending} onClick={() => undo(message.undo!)}>{labels.undo}</button>}
        </p>
      )}
      {runs.length === 0 ? (
        <section className="card start" data-testid="get-started">
          <h2>{labels.startTitle}</h2>
          <ol>
            <li>{labels.start1} <Link className={templates.length ? "button secondary" : "button"} href="/templates/new">{labels.newTemplate}</Link></li>
            <li>{labels.start2} <button type="button" disabled={templates.length === 0} onClick={() => setApplying(true)}>{labels.assign}</button></li>
          </ol>
        </section>
      ) : shown.length === 0 ? <p className="muted">{labels.noMatch}</p> : (
        <div
          className="tl-scroll"
          ref={scroller}
          onPointerDown={(e) => {
            const dot = (e.target as HTMLElement).closest<HTMLElement>("[data-link-from]");
            if (!dot || pending || e.button !== 0 || e.pointerType === "touch") return;
            e.preventDefault();
            const key = dot.dataset.linkFrom!;
            const [runId, unitId] = key.split(":") as [string, string];
            const item = runs.find((r) => r.runId === runId)?.items.find((i) => i.unitId === unitId);
            if (item) setDrag({ key, runId, unitId, kind: "link", startDay: toDayNumber(item.startDate), dueDay: toDayNumber(item.dueDate), startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
          }}
        >
          <Chart
            rows={rows}
            links={links}
            min={min}
            max={max}
            dayW={dayW}
            locale={locale}
            today={today}
            endLabel={labels.planEnd}
            overlay={ghost}
            head={<div className="tl-cells"><span className="tl-name">{labels.name}</span><span className="tl-col">{labels.startShort}</span><span className="tl-col">{labels.dueShort}</span><span className="tl-col">%</span></div>}
          />
          {drag?.kind === "link" && <LinkCatcher onMove={move} onUp={end} onCancel={() => setDrag(null)} />}
        </div>
      )}
      {panelAlive && (
        <Panel
          key={JSON.stringify(panel)}
          run={panelRun}
          target={panel}
          labels={labels}
          onClose={(result) => {
            setPanel(null);
            if (result?.ok && result.moved) report(panelRun.runId, result, undefined, "unitId" in panel ? panel.unitId : undefined);
            router.refresh();
          }}
        />
      )}
      {applying && <ApplyDialog templates={templates} projects={projects} labels={labels} locale={locale} onClose={() => setApplying(false)} />}
    </div>
  );
}

/** 연결 긋는 동안의 움직임·놓기를 창 전체에서 받는다. */
function LinkCatcher({ onMove, onUp, onCancel }: { onMove: (e: React.PointerEvent) => void; onUp: (e: React.PointerEvent) => void; onCancel: () => void }) {
  const handlers = useRef({ onMove, onUp, onCancel });
  handlers.current = { onMove, onUp, onCancel };
  useEffect(() => {
    const move = (e: PointerEvent) => handlers.current.onMove(e as unknown as React.PointerEvent);
    const up = (e: PointerEvent) => handlers.current.onUp(e as unknown as React.PointerEvent);
    window.addEventListener("pointermove", move);
    const cancel = () => handlers.current.onCancel();
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, []);
  return null;
}
