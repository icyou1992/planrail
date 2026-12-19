"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteTargetAction, renameTargetAction } from "../../actions";
import { DeleteButton } from "../../ui";

type Labels = Record<"rename" | "remove" | "save" | "close" | "confirm" | "errConflict" | "errInvalid", string>;

export function ProjectRow({ id, name, runs, labels }: { id: string; name: string; runs: { id: string; name: string }[]; labels: Labels }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return (
    <li data-testid={`project-${name}`}>
      {editing ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await renameTargetAction({ id, name: value });
              if (res.ok) { setEditing(false); setError(""); }
              else setError(res.error === "errConflict" ? labels.errConflict : labels.errInvalid);
            });
          }}
        >
          <input aria-label={labels.rename} value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} autoFocus />
          <button type="submit" disabled={pending}>{labels.save}</button>
          <button type="button" className="link" onClick={() => { setEditing(false); setValue(name); setError(""); }}>{labels.close}</button>
          {error && <span role="alert" className="error">{error}</span>}
        </form>
      ) : (
        <>
          <strong>{name}</strong>{" "}
          {runs.map((r) => <Link key={r.id} href={`/runs/${r.id}`} className="chip">{r.name}</Link>)}
          <button type="button" className="link" onClick={() => { setValue(name); setEditing(true); }}>{labels.rename}</button>
          <DeleteButton action={deleteTargetAction} id={id} confirm={labels.confirm} label={labels.remove} errorText={labels.errInvalid} />
        </>
      )}
    </li>
  );
}
