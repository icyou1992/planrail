"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addItemAction, toggleAction } from "../../../actions";
import { EditPanel } from "../../timeline/EditPanel";

type Item = { unitId: string; title: string; startDate: string; dueDate: string; done: boolean; locked: boolean };
type Props = { runId: string; runName: string; items: Item[]; defaultDate: string; labels: Record<string, string> };

export function Checklist({ runId, runName, items, defaultDate, labels }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // 눌렀을 때 바로 바뀌어 보이게 로컬 값을 먼저 바꾸고, 서버가 거절하면 되돌린다.
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const doneOf = (i: Item) => local[i.unitId] ?? i.done;
  const edited = items.find((i) => i.unitId === editing);

  const toggle = (i: Item, done: boolean) => {
    setLocal((m) => ({ ...m, [i.unitId]: done }));
    start(async () => {
      const res = await toggleAction({ runId, unitId: i.unitId, done });
      if (!res.ok) setLocal((m) => ({ ...m, [i.unitId]: !done }));
      router.refresh();
    });
  };

  const add = () =>
    start(async () => {
      const last = items.at(-1)?.dueDate ?? defaultDate;
      const res = await addItemAction({ runId, title, startDate: last, dueDate: last });
      if (res.ok) { setTitle(""); setError(""); router.refresh(); }
      else setError(labels[res.error] ?? labels.errInvalid ?? "");
    });

  return (
    <>
      <ul className="list checklist">
        {items.map((i) => (
          <li key={i.unitId}>
            <label className="inline">
              <input type="checkbox" checked={doneOf(i)} aria-label={`${labels.done}: ${i.title}`} onChange={(e) => toggle(i, e.target.checked)} />
              <span className={doneOf(i) ? "struck" : ""}>{i.title}</span>
            </label>
            <span className="muted"> {i.startDate} → {i.dueDate}{i.locked ? " 🔒" : ""}</span>{" "}
            <button type="button" className="link" aria-label={`${labels.edit}: ${i.title}`} onClick={() => setEditing(i.unitId)}>{labels.edit}</button>
          </li>
        ))}
      </ul>
      <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label>{labels.addWorkPackage}<input name="newWorkPackage" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
        <button type="submit" className="secondary" disabled={pending || title.trim() === ""}>{labels.add}</button>
        {error && <span role="alert" className="error">{error}</span>}
      </form>
      {edited && (
        <EditPanel
          key={edited.unitId}
          runId={runId}
          runName={runName}
          item={{ ...edited, done: doneOf(edited) }}
          labels={labels}
          onClose={() => { setEditing(null); setLocal({}); router.refresh(); }}
        />
      )}
    </>
  );
}
