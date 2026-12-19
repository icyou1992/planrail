"use client";

import { useActionState, useEffect, useRef } from "react";
import type { FormState } from "../actions";

export function TargetsForm({ action, labels }: { action: (prev: FormState, data: FormData) => Promise<FormState>; labels: { title: string; help: string; add: string; error: string } }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.saved) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={formAction} className="stack">
      <label>
        {labels.title}
        <textarea name="names" rows={4} required placeholder="Acme Corp&#10;Globex" />
        <small className="muted">{labels.help}</small>
      </label>
      {state.error && <p role="alert" className="error">{labels.error}</p>}
      <button type="submit" disabled={pending}>{labels.add}</button>
    </form>
  );
}
