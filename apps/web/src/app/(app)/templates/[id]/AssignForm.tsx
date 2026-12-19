"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import type { FormState } from "../../../actions";

type Props = {
  action: (prev: FormState, data: FormData) => Promise<FormState>;
  templateId: string;
  targets: { id: string; name: string }[];
  labels: Record<string, string>;
  children: ReactNode;
};

export function AssignForm({ action, templateId, targets, labels, children }: Props) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [holidays, setHolidays] = useState("");
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  if (targets.length === 0) return <p className="muted">{labels.noTargets}</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => formAction(data)); }} className="stack card">
      <input type="hidden" name="templateId" value={templateId} />
      <fieldset>
        <legend>{labels.targets}</legend>
        {targets.map((x) => (
          <label key={x.id} className="inline">
            <input type="checkbox" name="targetIds" value={x.id} checked={picked.has(x.id)} onChange={() => toggle(x.id)} /> {x.name}
          </label>
        ))}
        <button type="button" className="link" onClick={() => setPicked(new Set(targets.map((x) => x.id)))}>{labels.selectAll}</button>
      </fieldset>
      <div className="row">
        <label>{labels.startDate}<input type="date" name="startDate" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label>{labels.endDate}<input type="date" name="endDate" required value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <label>{labels.holidays}<input name="holidays" placeholder="2026-12-25, 2027-01-01" value={holidays} onChange={(e) => setHolidays(e.target.value)} /></label>
      {children}
      <label className="inline"><input type="checkbox" name="again" /> {labels.applyAgain}</label>
      {state.error && <p role="alert" className="error">{labels[state.error] ?? labels.errInvalid}</p>}
      <button type="submit" disabled={pending || picked.size === 0}>{labels.assign}</button>
    </form>
  );
}
