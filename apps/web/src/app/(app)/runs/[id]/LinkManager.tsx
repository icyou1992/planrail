"use client";

import { useActionState } from "react";
import { createLinkAction, revokeLinkAction, type FormState } from "../../../actions";

type Link = { id: string; label: string; views: number; lastViewed: string; createdAt: string; expiresAt: string; status: string };
type Labels = Record<"label" | "expiry" | "create" | "shownOnce" | "none" | "revoke" | "active" | "revoked" | "expired" | "views" | "lastViewed" | "error" | "showBaseline" | "confirmRevoke", string>;

export function LinkManager({ runId, links, labels }: { runId: string; links: Link[]; labels: Labels }) {
  const [state, formAction, pending] = useActionState(createLinkAction, {} as FormState);
  return (
    <div className="stack">
      <form action={formAction} className="row">
        <input type="hidden" name="runId" value={runId} />
        <label>{labels.label}<input name="label" maxLength={80} /></label>
        <label>{labels.expiry}<input name="days" type="number" min={1} max={365} defaultValue={90} style={{ width: "6rem" }} /></label>
        <label className="inline"><input type="checkbox" name="showBaseline" /> {labels.showBaseline}</label>
        <button type="submit" disabled={pending}>{labels.create}</button>
      </form>
      {state.error && <p role="alert" className="error">{labels.error}</p>}
      {state.url && (
        <div className="notice" data-testid="new-link">
          <p>{labels.shownOnce}</p>
          <input readOnly value={state.url} aria-label="share url" onFocus={(e) => e.currentTarget.select()} style={{ width: "100%" }} />
        </div>
      )}
      {links.length === 0 ? <p className="muted">{labels.none}</p> : (
        <ul className="list">
          {links.map((l) => (
            <li key={l.id} data-testid="link-row" data-status={l.status}>
              <strong>{l.label || "—"}</strong>{" "}
              <span className={`badge ${l.status}`}>{l.status === "active" ? labels.active : l.status === "revoked" ? labels.revoked : labels.expired}</span>{" "}
              <span className="muted">{l.createdAt}{l.expiresAt ? ` → ${l.expiresAt}` : ""} · {labels.views.replace("{n}", String(l.views))}{l.lastViewed ? ` · ${labels.lastViewed.replace("{date}", l.lastViewed)}` : ""}</span>
              {l.status === "active" && (
                <form action={revokeLinkAction} style={{ display: "inline" }}>
                  <input type="hidden" name="linkId" value={l.id} />
                  <input type="hidden" name="runId" value={runId} />
                  <button type="submit" className="link" onClick={(e) => { if (!window.confirm(labels.confirmRevoke)) e.preventDefault(); }}>{labels.revoke}</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
