import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "../../../../server/db";
import { AppError } from "../../../../server/errors";
import { getRun } from "../../../../server/runs";
import { percentOf } from "../../../../lib/tree";
import { parseWorkDays } from "../../../../server/templates";
import { getT } from "../../../../server/web";
import { messages } from "../../../../lib/messages";
import { deleteRunAction, rebaselineAction } from "../../../actions";
import { DeleteButton } from "../../../ui";
import { WorkDays } from "../../../WorkDays";
import { RebaselineButton } from "./RebaselineButton";
import { NoteForm } from "./NoteForm";
import { LinkManager } from "./LinkManager";
import { SettingsForm } from "./SettingsForm";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await getRun(db, id).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const { t, locale } = await getT();
  const now = Date.now();
  const links = run.links.map((l) => ({
    id: l.id,
    label: l.label,
    views: l.viewCount,
    lastViewed: l.lastViewedAt ? l.lastViewedAt.toISOString().slice(0, 10) : "",
    createdAt: l.createdAt.toISOString().slice(0, 10),
    expiresAt: l.expiresAt ? l.expiresAt.toISOString().slice(0, 10) : "",
    status: l.revokedAt ? "revoked" : l.expiresAt && l.expiresAt.getTime() <= now ? "expired" : "active",
  }));
  const m = messages[locale];
  return (
    <>
      <p><Link href="/">← {t("timelineTitle")}</Link></p>
      <h1>{run.target.name}</h1>
      <p className="muted"><Link href={`/templates/${run.templateId}`}>{run.template.name}</Link> · {run.startDate} → {run.endDate} · {t("percentDone", { n: percentOf(run.items) })}</p>
      <p>{t("runIntro")}</p>
      <p className="muted">{t("rebaselineHelp")}</p>
      <p className="row">
        <Link className="button" href={`/?run=${run.id}`}>{t("gantt")}</Link>
        <RebaselineButton action={rebaselineAction} id={run.id} confirm={t("confirmRebaseline")} label={t("rebaseline")} done={t("saved")} error={t("errInvalid")} />
      </p>
      <section className="card">
        <h2>{t("shareTitle")}</h2>
        <p className="muted">{t("shareHelp")}</p>
        <LinkManager
          runId={run.id}
          links={links}
          labels={{
            label: m.shareLabel, expiry: m.shareExpiry, create: m.createLink, shownOnce: m.linkShownOnce, none: m.noLinks, revoke: m.revoke,
            active: m.statusActive, revoked: m.statusRevoked, expired: m.statusExpired, views: m.views, lastViewed: m.lastViewed, error: m.errInvalid, showBaseline: m.showBaselineOnLink, confirmRevoke: m.confirmRevoke,
          }}
        />
      </section>
      <section className="card">
        <h2>{t("settings")}</h2>
        <p className="muted">{t("settingsHelp")}</p>
        <SettingsForm runId={run.id} startDate={run.startDate} endDate={run.endDate} holidays={run.holidays.split(",").filter(Boolean).join(", ")} labels={{ start: t("startDate"), end: t("endDate"), holidays: t("holidays"), save: t("saveChanges"), holidaysExample: t("holidaysExample"), saved: t("saved"), error: t("errInvalid"), overflowNote: t("overflowNote"), redistributeConflict: t("redistributeConflict") }}>
          <WorkDays locale={locale} legend={t("workDays")} selected={parseWorkDays(run.workDays)} />
        </SettingsForm>
      </section>
      <section className="card">
        <NoteForm runId={run.id} note={run.internalNote} labels={{ title: t("internalNote"), save: t("saveNote"), saved: t("saved"), error: t("errInvalid") }} />
      </section>
      <DeleteButton action={deleteRunAction} id={run.id} confirm={t("confirmDeleteRun")} label={t("deleteSchedule")} to="/" errorText={t("errInvalid")} />
    </>
  );
}
