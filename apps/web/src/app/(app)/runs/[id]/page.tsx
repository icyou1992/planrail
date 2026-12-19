import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "../../../../server/db";
import { AppError } from "../../../../server/errors";
import { getRun, percentDone } from "../../../../server/runs";
import { getT } from "../../../../server/session";
import { Checklist } from "./Checklist";
import { NoteForm } from "./NoteForm";
import { LinkManager } from "./LinkManager";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(db, id).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const { t } = await getT();
  const now = Date.now();
  const links = run.links.map((l) => ({
    id: l.id,
    label: l.label,
    views: l.viewCount,
    createdAt: l.createdAt.toISOString().slice(0, 10),
    expiresAt: l.expiresAt ? l.expiresAt.toISOString().slice(0, 10) : "",
    status: l.revokedAt ? "revoked" : l.expiresAt && l.expiresAt.getTime() <= now ? "expired" : "active",
  }));
  const L = (k: Parameters<typeof t>[0]) => t(k);
  return (
    <>
      <p><Link href="/timeline">← {t("timelineTitle")}</Link></p>
      <h1>{run.target.name}</h1>
      <p className="muted">{run.template.name} · {run.startDate} → {run.endDate} · {t("percentDone", { n: percentDone(run.items) })}</p>
      <section className="card">
        <h2>{t("checklist")}</h2>
        <Checklist runId={run.id} doneLabel={L("done")} items={run.items.map((i) => ({ unitId: i.unitId, title: i.title, startDate: i.startDate, dueDate: i.dueDate, done: i.done, locked: i.locked }))} />
      </section>
      <section className="card">
        <NoteForm runId={run.id} note={run.internalNote} labels={{ title: L("internalNote"), save: L("saveNote"), error: L("errInvalid") }} />
      </section>
      <section className="card">
        <h2>{t("shareTitle")}</h2>
        <p className="muted">{t("shareHelp")}</p>
        <LinkManager
          runId={run.id}
          links={links}
          labels={{
            label: L("shareLabel"), expiry: L("shareExpiry"), create: L("createLink"), shownOnce: L("linkShownOnce"), none: L("noLinks"), revoke: L("revoke"),
            active: L("statusActive"), revoked: L("statusRevoked"), expired: L("statusExpired"), views: L("views"), error: L("errInvalid"),
          }}
        />
      </section>
    </>
  );
}
