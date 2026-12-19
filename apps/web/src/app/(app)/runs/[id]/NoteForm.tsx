"use client";

import { useActionState } from "react";
import { noteAction, type FormState } from "../../../actions";

export function NoteForm({ runId, note, labels }: { runId: string; note: string; labels: { title: string; save: string; error: string } }) {
  const [state, formAction, pending] = useActionState(noteAction, {} as FormState);
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="runId" value={runId} />
      <label>
        {labels.title}
        <textarea name="note" rows={4} maxLength={5000} defaultValue={note} />
      </label>
      {state.error && <p role="alert" className="error">{labels.error}</p>}
      <button type="submit" disabled={pending}>{labels.save}</button>
    </form>
  );
}
