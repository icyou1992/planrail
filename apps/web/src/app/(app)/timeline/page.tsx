import { db } from "../../../server/db";
import { timeline } from "../../../server/runs";
import { getT } from "../../../server/web";
import { messages } from "../../../lib/messages";
import { Timeline } from "./Timeline";

const KEYS = ["timelineEmpty", "moveHint", "planEnd", "overflowNote", "conflictNote", "locked", "done", "following", "search", "hideFinished", "zoomDay", "zoomWeek", "today", "undo", "moved", "noMatch", "editTitle", "title", "startDate", "dueDate", "saveChanges", "close", "delete", "addAfter", "confirmDeleteItem", "percentDone", "errNotFound", "errConflict", "errInvalid"] as const;

export default async function TimelinePage({ searchParams }: { searchParams: Promise<{ skipped?: string }> }) {
  const { skipped } = await searchParams;
  const { t, locale } = await getT();
  const runs = await timeline(db);
  const skippedCount = Number(skipped);
  return (
    <>
      <h1>{t("timelineTitle")}</h1>
      {Number.isInteger(skippedCount) && skippedCount > 0 && <p className="notice">{t("skippedAlready", { n: skippedCount })}</p>}
      <Timeline runs={runs} locale={locale} labels={Object.fromEntries(KEYS.map((k) => [k, messages[locale][k]]))} />
    </>
  );
}
