"use client";

import { useEffect, useState, useTransition } from "react";
import type { Messages } from "../../lib/messages";
import type { ItemDto, Kind } from "../../lib/tree";
import { descendants, hasOpenWork } from "../../lib/tree";
import type { RunDto } from "../../server/runs";
import { addItemAction, deleteItemAction, linkAction, moveAction, unlinkAction, updateItemAction, type MoveState, type Result } from "../actions";

export type PanelTarget = { runId: string; unitId: string } | { runId: string; add: { parentId?: string; afterUnitId?: string } };
type Props = { run: RunDto; target: PanelTarget; labels: Messages; onClose: (result?: MoveState) => void };

/** 막대·행에서 여는 편집 창. 끌기 어려운 화면(휴대폰·키보드)에서도 모든 변경을 여기서 할 수 있다. */
export function Panel(props: Props) {
  return "add" in props.target ? <AddForm {...props} add={props.target.add} /> : <EditForm {...props} unitId={props.target.unitId} />;
}

function Shell({ title, sub, close, onClose, children }: { title: string; sub: string; close: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="panel" role="dialog" aria-label={title} data-testid="edit-panel" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="panel-head">
        <h2>{title}</h2>
        <button type="button" className="link x" aria-label={close} title={close} onClick={onClose}>×</button>
      </div>
      <p className="muted">{sub}</p>
      {children}
    </div>
  );
}

function useApply(labels: Messages, onClose: Props["onClose"]) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const apply = (fn: () => Promise<Result | MoveState>, keepOpen = false) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(labels[res.error]);
      else {
        setError("");
        if (!keepOpen) onClose("previous" in res ? res : undefined);
      }
    });
  return { error, pending, apply };
}

function AddForm({ run, add, labels, onClose }: Props & { add: { parentId?: string; afterUnitId?: string } }) {
  const anchor = run.items.find((i) => i.unitId === (add.afterUnitId ?? add.parentId));
  const last = anchor?.dueDate ?? run.items.at(-1)?.dueDate ?? run.startDate;
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("task");
  const [startDate, setStart] = useState(last);
  const [dueDate, setDue] = useState(last);
  const { error, pending, apply } = useApply(labels, onClose);
  return (
    <Shell close={labels.close} title={labels.addWorkPackage} sub={`${run.targetName}${anchor ? ` · ${anchor.title}` : ""}`} onClose={() => onClose()}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); apply(() => addItemAction({ runId: run.runId, kind, ...add, title, startDate, dueDate })); }}>
        <label>{labels.kind}
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="task">{labels.kindTask}</option>
            <option value="milestone">{labels.kindMilestone}</option>
            <option value="phase">{labels.kindPhase}</option>
          </select>
        </label>
        <label>{labels.title}<input name="title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
        {kind !== "phase" && <label>{kind === "milestone" ? labels.date : labels.startDate}<input name="startDate" type="date" required value={startDate} onChange={(e) => { setStart(e.target.value); if (e.target.value > dueDate) setDue(e.target.value); }} /></label>}
        {kind === "task" && <label>{labels.dueDate}<input name="dueDate" type="date" required value={dueDate} min={startDate} onChange={(e) => setDue(e.target.value)} /></label>}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="row">
          <button type="submit" disabled={pending || title.trim() === ""}>{labels.add}</button>
        </div>
      </form>
    </Shell>
  );
}

function EditForm({ run, unitId, labels, onClose }: Props & { unitId: string }) {
  const item = run.items.find((i) => i.unitId === unitId) as ItemDto;
  const phase = item.kind === "phase";
  const below = descendants(run.items, unitId);
  const spanStart = phase ? run.items.filter((i) => below.includes(i.unitId) && i.kind !== "phase").map((i) => i.startDate).sort()[0] ?? item.startDate : item.startDate;
  const [title, setTitle] = useState(item.title);
  const [startDate, setStart] = useState(spanStart);
  const [dueDate, setDue] = useState(item.dueDate);
  const [progress, setProgress] = useState(item.progress);
  const [locked, setLocked] = useState(item.locked);
  const [pred, setPred] = useState("");
  const [lag, setLag] = useState(0);
  const { error, pending, apply } = useApply(labels, onClose);
  const runId = run.runId;
  // 편집 창을 연 채로 연결을 바꾸면 서버가 날짜를 민다. 옛 날짜를 그대로 저장해 되돌리지 않게 따라간다.
  useEffect(() => { setStart(spanStart); setDue(item.dueDate); }, [spanStart, item.dueDate]);
  const hasWork = !phase || hasOpenWork(run.items, unitId);

  const incoming = run.links.filter((l) => l.to === unitId);
  const titleOf = (id: string) => run.items.find((i) => i.unitId === id)?.title ?? id;
  const candidates = run.items.filter((i) => i.kind !== "phase" && i.unitId !== unitId && !incoming.some((l) => l.from === i.unitId));

  const save = () =>
    apply(async () => {
      const res = await updateItemAction({ runId, unitId, title, startDate: phase ? item.startDate : startDate, dueDate: phase ? item.dueDate : dueDate, locked, progress });
      if (!res.ok || !phase || startDate === spanStart) return res;
      return moveAction({ runId, unitId, kind: "move", date: startDate }); // 단계의 시작일 = 아래 작업 전체 이동
    });

  return (
    <Shell close={labels.close} title={labels.editTitle} sub={`${run.targetName} · ${run.templateName}`} onClose={() => onClose()}>
      <form id="edit-item" className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>{labels.title}<input name="title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
        {hasWork && <label>{item.kind === "milestone" ? labels.date : labels.startDate}<input name="startDate" type="date" required value={startDate} onChange={(e) => setStart(e.target.value)} /></label>}
        {item.kind === "task" && <label>{labels.dueDate}<input name="dueDate" type="date" required value={dueDate} min={startDate} onChange={(e) => setDue(e.target.value)} /></label>}
        {item.kind === "task" && (
          <label>{labels.progressPct}
            <input name="progress" type="number" min={0} max={100} step={5} value={progress} onChange={(e) => setProgress(Number(e.target.value))} />
          </label>
        )}
        {!phase && <label className="inline"><input name="done" type="checkbox" checked={progress === 100} onChange={(e) => setProgress(e.target.checked ? 100 : 0)} /> {labels.done}</label>}
        {!phase && <label className="inline"><input name="locked" type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> {labels.locked}</label>}
        {!phase && <small className="muted">{labels.lockHelp}</small>}
        {item.baselineDue && !phase && <p className="muted">{labels.baseline}: {item.baselineStart} → {item.baselineDue}</p>}
      </form>

      {!phase && (
        <fieldset className="stack" data-testid="predecessors">
          <legend>{labels.predecessors}</legend>
          <small className="muted">{labels.predHelp}</small>
          {incoming.length === 0 && <p className="muted">{labels.none}</p>}
          {incoming.map((l) => (
            <div key={l.from} className="row">
              <span>{titleOf(l.from)}</span>
              <label className="inline">{labels.lag}
                <input type="number" min={-1} max={365} defaultValue={l.lag} style={{ width: "4.5rem" }} onBlur={(e) => Number(e.target.value) !== l.lag && apply(() => linkAction({ runId, from: l.from, to: unitId, lag: Number(e.target.value) }), true)} />
              </label>
              <button type="button" className="link" onClick={() => apply(() => unlinkAction({ runId, from: l.from, to: unitId }), true)}>{labels.remove}</button>
            </div>
          ))}
          <div className="row">
            <select aria-label={labels.addPredecessor} value={pred} onChange={(e) => setPred(e.target.value)}>
              <option value="">{labels.addPredecessor}</option>
              {candidates.map((i) => <option key={i.unitId} value={i.unitId}>{i.title}</option>)}
            </select>
            <label className="inline">{labels.lag}<input type="number" min={-1} max={365} value={lag} onChange={(e) => setLag(Number(e.target.value))} style={{ width: "4.5rem" }} /></label>
            <button type="button" className="secondary" disabled={pending || pred === ""} onClick={() => apply(async () => { const r = await linkAction({ runId, from: pred, to: unitId, lag }); if (r.ok) setPred(""); return r; }, true)}>{labels.add}</button>
          </div>
        </fieldset>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row panel-actions">
        <button type="submit" form="edit-item" disabled={pending}>{labels.saveChanges}</button>
        <button
          type="button"
          className="link danger"
          disabled={pending}
          onClick={() => {
            const msg = below.length > 0 ? labels.confirmDeletePhase.replace("{n}", String(below.length)) : labels.confirmDeleteItem;
            if (window.confirm(msg)) apply(() => deleteItemAction({ runId, unitId }));
          }}
        >
          {labels.delete}
        </button>
      </div>
    </Shell>
  );
}
