"use client";

import { startTransition, useActionState } from "react";
import { noteAction, type FormState } from "../../../actions";

export function NoteForm({ runId, note, labels }: { runId: string; note: string; labels: { title: string; save: string; saved: string; error: string } }) {
  const [state, formAction, pending] = useActionState(noteAction, {} as FormState);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => formAction(data)); }} className="stack">
      <input type="hidden" name="runId" value={runId} />
      <label>
        {labels.title}
        <textarea name="note" rows={4} maxLength={5000} defaultValue={note} />
      </label>
      {state.error && <p role="alert" className="error">{labels.error}</p>}
      {state.saved && <p role="status" className="notice">{labels.saved}</p>}
      <button type="submit" disabled={pending}>{labels.save}</button>
    </form>
  );
}
