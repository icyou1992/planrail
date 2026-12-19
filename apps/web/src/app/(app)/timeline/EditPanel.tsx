"use client";

import { useState, useTransition } from "react";
import type { ItemDto } from "../../../server/runs";
import { addItemAction, deleteItemAction, toggleAction, updateItemAction, type Result } from "../../actions";

type Props = { runId: string; runName: string; item: ItemDto; labels: Record<string, string>; onClose: () => void };

/** 막대를 누르면 뜨는 편집 창. 끌기 어려운 화면(휴대폰)에서도 모든 변경을 여기서 할 수 있다. */
export function EditPanel({ runId, runName, item, labels, onClose }: Props) {
  const [title, setTitle] = useState(item.title);
  const [startDate, setStart] = useState(item.startDate);
  const [dueDate, setDue] = useState(item.dueDate);
  const [locked, setLocked] = useState(item.locked);
  const [done, setDone] = useState(item.done);
  const [newTitle, setNewTitle] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const apply = (fn: () => Promise<Result>) =>
    start(async () => {
      const res = await fn();
      if (res.ok) onClose();
      else setError(labels[res.error] ?? labels.errInvalid ?? "");
    });

  const dirty = title !== item.title || startDate !== item.startDate || dueDate !== item.dueDate || locked !== item.locked || done !== item.done;
  const persist = async (): Promise<Result> => {
    const res = await updateItemAction({ runId, unitId: item.unitId, title, startDate, dueDate, locked });
    if (!res.ok || done === item.done) return res;
    return toggleAction({ runId, unitId: item.unitId, done });
  };
  const save = () => apply(persist);
  // 위 칸을 고치다 저장 전에 «뒤에 추가»를 눌러도 고친 내용이 사라지지 않게 먼저 저장한다.
  const addAfter = () =>
    apply(async () => {
      if (dirty) {
        const res = await persist();
        if (!res.ok) return res;
      }
      return addItemAction({ runId, afterUnitId: item.unitId, title: newTitle, startDate: dueDate, dueDate });
    });

  return (
    <div className="panel" role="dialog" aria-label={labels.editTitle} data-testid="edit-panel" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <h2>{labels.editTitle}</h2>
      <p className="muted">{runName}</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>{labels.title}<input name="title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
        <label>{labels.startDate}<input name="startDate" type="date" value={startDate} onChange={(e) => setStart(e.target.value)} /></label>
        <label>{labels.dueDate}<input name="dueDate" type="date" value={dueDate} min={startDate} onChange={(e) => setDue(e.target.value)} /></label>
        <label className="inline"><input name="done" type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> {labels.done}</label>
        <label className="inline"><input name="locked" type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> {labels.locked}</label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="row">
          <button type="submit" disabled={pending}>{labels.saveChanges}</button>
          <button type="button" className="secondary" onClick={onClose}>{labels.close}</button>
          <button type="button" className="link danger" disabled={pending} onClick={() => { if (window.confirm(labels.confirmDeleteItem)) apply(() => deleteItemAction({ runId, unitId: item.unitId })); }}>{labels.delete}</button>
        </div>
      </form>
      <form className="row" onSubmit={(e) => { e.preventDefault(); addAfter(); }}>
        <label>{labels.addAfter}<input name="newTitle" value={newTitle} maxLength={200} onChange={(e) => setNewTitle(e.target.value)} /></label>
        <button type="submit" className="secondary" disabled={pending || newTitle.trim() === ""}>+</button>
      </form>
    </div>
  );
}
