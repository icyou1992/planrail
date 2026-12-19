import Link from "next/link";
import { db } from "../../server/db";
import { listTargets, listTemplates } from "../../server/templates";
import { getT } from "../../server/session";
import { addTargetsAction } from "../actions";
import { TargetsForm } from "./TargetsForm";

export default async function Home() {
  const { t } = await getT();
  const [templates, targets] = await Promise.all([listTemplates(db), listTargets(db)]);
  return (
    <>
      <h1>{t("homeTitle")}</h1>
      <div className="grid2">
        <section className="card">
          <h2>{t("templates")}</h2>
          {templates.length === 0 ? <p className="muted">{t("noTemplates")}</p> : (
            <ul className="list">
              {templates.map((tpl) => (
                <li key={tpl.id}>
                  <Link href={`/templates/${tpl.id}`}>{tpl.name}</Link> <span className="muted">· {t("runsCount", { n: tpl.runCount })}</span>
                </li>
              ))}
            </ul>
          )}
          <p><Link className="button" href="/templates/new">{t("newTemplate")}</Link></p>
        </section>
        <section className="card">
          <h2>{t("targets")}</h2>
          {targets.length === 0 ? <p className="muted">{t("noTargets")}</p> : (
            <ul className="list">
              {targets.map((x) => <li key={x.id}>{x.name} <span className="muted">· {t("runsCount", { n: x._count.runs })}</span></li>)}
            </ul>
          )}
          <TargetsForm action={addTargetsAction} labels={{ title: t("addTargets"), help: t("addTargetsHelp"), add: t("add"), error: t("errInvalid") }} />
        </section>
      </div>
    </>
  );
}
