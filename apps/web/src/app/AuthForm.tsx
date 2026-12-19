"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";

type Labels = { email: string; password: string; passwordHint: string; submit: string; errors: Record<string, string> };

export function AuthForm({ action, labels, newPassword }: { action: (prev: FormState, data: FormData) => Promise<FormState>; labels: Labels; newPassword: boolean }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="stack card">
      <label>
        {labels.email}
        <input name="email" type="email" required autoComplete="username" autoFocus defaultValue={state.email ?? ""} />
      </label>
      <label>
        {labels.password}
        <input name="password" type="password" required minLength={newPassword ? 10 : 1} autoComplete={newPassword ? "new-password" : "current-password"} />
        {newPassword && <small className="muted">{labels.passwordHint}</small>}
      </label>
      {state.error && <p role="alert" className="error">{labels.errors[state.error]}</p>}
      <button type="submit" disabled={pending}>{labels.submit}</button>
    </form>
  );
}
