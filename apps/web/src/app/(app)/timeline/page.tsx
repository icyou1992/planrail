import { db } from "../../../server/db";
import { timeline } from "../../../server/runs";
import { getT } from "../../../server/session";
import { Timeline } from "./Timeline";

export default async function TimelinePage({ searchParams }: { searchParams: Promise<{ skipped?: string }> }) {
  const { skipped } = await searchParams;
  const { t } = await getT();
  const runs = await timeline(db);
  const keys = ["timelineEmpty", "moveHint", "planEnd", "overflowNote", "conflictNote", "locked", "done", "errNotFound", "errConflict", "errInvalid", "errUnauthorized"] as const;
  const skippedCount = Number(skipped);
  return (
    <>
      <h1>{t("timelineTitle")}</h1>
      {Number.isInteger(skippedCount) && skippedCount > 0 && <p className="notice">{t("skippedAlready", { n: skippedCount })}</p>}
      <Timeline runs={runs} labels={Object.fromEntries(keys.map((k) => [k, t(k)]))} percentLabel={t("percentDone", { n: 0 })} />
    </>
  );
}
