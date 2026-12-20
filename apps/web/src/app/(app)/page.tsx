import { db } from "../../server/db";
import { timeline } from "../../server/runs";
import { listTargets, listTemplates, parseWorkDays } from "../../server/templates";
import { getT } from "../../server/web";
import { messages } from "../../lib/messages";
import { Board } from "../gantt/Board";

export default async function GanttPage({ searchParams }: { searchParams: Promise<{ skipped?: string; run?: string; applied?: string }> }) {
  const { skipped, run, applied } = await searchParams;
  const { t, locale } = await getT();
  const [runs, templates, targets, workDays] = await Promise.all([timeline(db), listTemplates(db), listTargets(db), db.template.findMany({ select: { id: true, workDays: true } })]);
  const skippedCount = Number(skipped);
  return (
    <>
      <h1>{t("timelineTitle")}</h1>
      <p className={`muted${runs.length ? " timeline-intro" : ""}`}>{t("ganttIntro")}</p>
      {Number.isInteger(skippedCount) && skippedCount > 0 && <p className="notice">{t("skippedAlready", { n: skippedCount })}</p>}
      <Board
        runs={runs}
        templates={templates.map((x) => ({ id: x.id, name: x.name, workDays: parseWorkDays(workDays.find((w) => w.id === x.id)?.workDays ?? "1,2,3,4,5") }))}
        projects={targets.map((x) => ({ id: x.id, name: x.name }))}
        labels={messages[locale]}
        locale={locale}
        focus={run}
        applied={applied}
      />
    </>
  );
}
