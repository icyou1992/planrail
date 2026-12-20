"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import { updateRunAction, type FormState } from "../../../actions";

type Props = { runId: string; startDate: string; endDate: string; holidays: string; children: ReactNode; labels: Record<"start" | "end" | "holidays" | "holidaysExample" | "save" | "saved" | "error" | "overflowNote" | "redistributeConflict", string> };

export function SettingsForm(p: Props) {
  const [state, formAction, pending] = useActionState(updateRunAction, {} as FormState);
  const [start, setStart] = useState(p.startDate);
  const [end, setEnd] = useState(p.endDate);
  const [holidays, setHolidays] = useState(p.holidays);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => formAction(data)); }} className="stack">
      <input type="hidden" name="runId" value={p.runId} />
      <div className="row">
        <label>{p.labels.start}<input type="date" name="startDate" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label>{p.labels.end}<input type="date" name="endDate" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      {p.children}
      <label>{p.labels.holidays}<input name="holidays" placeholder={p.labels.holidaysExample} value={holidays} onChange={(e) => setHolidays(e.target.value)} /></label>
      {state.error && <p role="alert" className="error">{p.labels.error}</p>}
      {state.saved && <p role="status" className="notice">{p.labels.saved}</p>}
      {state.warnings?.map((w) => <p key={w} className="notice">{p.labels[w as "overflowNote" | "redistributeConflict"]}</p>)}
      <button type="submit" disabled={pending}>{p.labels.save}</button>
    </form>
  );
}
