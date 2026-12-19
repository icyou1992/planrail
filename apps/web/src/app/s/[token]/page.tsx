import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "../../../server/db";
import { publicView } from "../../../server/share";
import { getT } from "../../../server/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false, nocache: true } };

// 링크를 받은 사람이 보는 화면. 내부 레이아웃·로그인 정보와 아무것도 공유하지 않고,
// 서버 계층의 publicView() 가 돌려준 값만 그린다.
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await publicView(db, token);
  if (!view) notFound();
  const { t } = await getT();
  return (
    <main className="center share">
      <p className="muted">{t("publicTitle")}</p>
      <h1>{view.targetName}</h1>
      <div className="meter" role="progressbar" aria-valuenow={view.percent} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${view.percent}%` }} />
      </div>
      <p data-testid="share-percent"><strong>{view.percent}%</strong> <span className="muted">({view.doneCount}/{view.totalCount})</span></p>
      <section>
        <h2>{t("nextDue")}</h2>
        {view.nextDue ? <p data-testid="share-next">{view.nextDue.title} <span className="muted">· {view.nextDue.dueDate}</span></p> : <p>{t("nothingDue")}</p>}
      </section>
      {view.completed.length > 0 && (
        <section>
          <h2>{t("completed")}</h2>
          <ul className="list" data-testid="share-completed">{view.completed.map((c, i) => <li key={i}>✓ {c}</li>)}</ul>
        </section>
      )}
    </main>
  );
}
