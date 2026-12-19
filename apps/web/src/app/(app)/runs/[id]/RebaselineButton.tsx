"use client";

import { useState, useTransition } from "react";
import type { Result } from "../../../actions";

export function RebaselineButton({ action, id, confirm, label, done, error }: { action: (id: string) => Promise<Result>; id: string; confirm: string; label: string; done: string; error: string }) {
  const [state, setState] = useState<"" | "ok" | "error">("");
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" className="secondary" disabled={pending} onClick={() => window.confirm(confirm) && start(async () => setState((await action(id)).ok ? "ok" : "error"))}>{label}</button>
      {state === "ok" && <span role="status" className="muted">{done}</span>}
      {state === "error" && <span role="alert" className="error">{error}</span>}
    </>
  );
}
