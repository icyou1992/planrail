import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "../../../server/db";
import { publicView } from "../../../server/share";
import { getT } from "../../../server/web";
import { ShareGantt } from "./ShareGantt";
import { Legend } from "../../gantt/Legend";
import { messages } from "../../../lib/messages";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false, nocache: true } };

// 링크를 받은 사람이 보는 화면. 내부 레이아웃·관리 화면 정보와 아무것도 공유하지 않고,
// 서버 계층의 publicView() 가 돌려준 값만 그린다.
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await publicView(db, token);
  if (!view) notFound();
  const { t, locale } = await getT();
  const gantt = view.gantt;
  const lastDue = gantt?.rows.map((r) => r.dueDate).sort().at(-1);
  const late = !!gantt && !!lastDue && lastDue > gantt.endDate;
  return (
    <main className={`center share${gantt ? " wide" : ""}`}>
      <p className="muted">{t("publicTitle")}</p>
      <h1>{view.targetName}</h1>
      <div className="meter" role="progressbar" aria-valuenow={view.percent} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${view.percent}%` }} />
      </div>
      <p data-testid="share-percent">
        {gantt && gantt.rows.length > 0
          ? t("shareSummary", { p: view.percent, done: view.doneCount, total: view.totalCount, start: gantt.rows.map((r) => r.startDate).sort()[0]!, end: late ? `${lastDue} (${t("targetFinish", { date: gantt.endDate })})` : gantt.endDate })
          : <><strong>{view.percent}%</strong> <span className="muted">({view.doneCount}/{view.totalCount})</span></>}
      </p>
      <section>
        <h2>{t("nextDue")}</h2>
        {view.nextDue ? <p data-testid="share-next">{view.nextDue.title} <span className="muted">· {view.nextDue.dueDate}</span></p> : <p>{t("nothingDue")}</p>}
      </section>
      {gantt && (
        <>
          <p className="muted share-help">{t("shareIntro")}</p>
          <Legend
            labels={{ ...messages[locale], legWork: messages[locale].legStep, legGroup: messages[locale].legPhase }}
            only={["legWork", "legToday", "legEnd", ...(late ? ["legOver"] : []), ...(gantt.rows.some((r) => r.kind === "phase") ? ["legGroup"] : []), ...(gantt.rows.some((r) => r.kind === "milestone") ? ["legMilestone"] : []), ...(gantt.rows.some((r) => r.progress === 100) ? ["legDone"] : []), ...(gantt.showBaseline ? ["legBaseline"] : [])]}
          />
          <ShareGantt gantt={gantt} locale={locale} labels={{ name: t("name"), planEnd: t("planEnd") }} />
          <section>
            <h2>{t("schedule")}</h2>
            <ul className="list" data-testid="share-list">
              {gantt.rows.map((r) => (
                <li key={r.id} style={{ paddingLeft: r.depth * 16 }}>
                  {r.kind === "phase" ? <strong>{r.title}</strong> : <span>{r.kind === "milestone" ? "◆ " : r.progress === 100 ? "✓ " : ""}{r.title}</span>}{" "}
                  <span className="muted">
                    {r.kind === "milestone" ? r.startDate : `${r.startDate} → ${r.dueDate}`}
                    {r.kind !== "milestone" ? ` · ${r.progress}%` : ""}
                    {gantt.showBaseline && r.baselineDue && r.baselineDue !== r.dueDate ? ` · ${t("baseline")} ${r.baselineDue}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {!gantt && view.completed.length > 0 && (
        <section>
          <h2>{t("completed")}</h2>
          <ul className="list" data-testid="share-completed">{view.completed.map((c, i) => <li key={i}>✓ {c}</li>)}</ul>
        </section>
      )}
    </main>
  );
}
