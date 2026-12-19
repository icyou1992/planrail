"use client";

import { useActionState, useState } from "react";
import type { FormState } from "../../../actions";

type Props = {
  action: (prev: FormState, data: FormData) => Promise<FormState>;
  templateId: string;
  targets: { id: string; name: string }[];
  labels: Record<string, string>;
};

export function AssignForm({ action, templateId, targets, labels }: Props) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  if (targets.length === 0) return <p className="muted">{labels.noTargets}</p>;
  return (
    <form action={formAction} className="stack card">
      <input type="hidden" name="templateId" value={templateId} />
      <fieldset>
        <legend>{labels.targets}</legend>
        {targets.map((x) => (
          <label key={x.id} className="inline">
            <input type="checkbox" name="targetIds" value={x.id} checked={picked.has(x.id)} onChange={() => toggle(x.id)} /> {x.name}
          </label>
        ))}
        <button type="button" className="link" onClick={() => setPicked(new Set(targets.map((x) => x.id)))}>✓ all</button>
      </fieldset>
      <div className="row">
        <label>{labels.startDate}<input type="date" name="startDate" required /></label>
        <label>{labels.endDate}<input type="date" name="endDate" required /></label>
      </div>
      <label>{labels.holidays}<input name="holidays" placeholder="2026-12-25, 2027-01-01" /></label>
      {state.error && <p role="alert" className="error">{labels[state.error] ?? labels.errInvalid}</p>}
      <button type="submit" disabled={pending || picked.size === 0}>{labels.assign}</button>
    </form>
  );
}
