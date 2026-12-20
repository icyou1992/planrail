import Link from "next/link";
import { db } from "../../../server/db";
import { listTargets, listTemplates } from "../../../server/templates";
import { getT } from "../../../server/web";
import { addTargetsAction } from "../../actions";
import { ProjectRow } from "./ProjectRow";
import { TargetsForm } from "./TargetsForm";

export default async function Home() {
  const { t } = await getT();
  const [templates, targets] = await Promise.all([listTemplates(db), listTargets(db)]);
  return (
    <>
      <h1>{t("navManage")}</h1>
      <div className="grid2">
        <section className="card">
          <h2>{t("templates")}</h2>
          <p className="muted">{t("templatesHelp")}</p>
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
          <p className="muted">{t("projectsHelp")}</p>
          {targets.length === 0 ? <p className="muted">{t("noTargets")}</p> : (
            <ul className="list">
              {targets.map((x) => (
                <ProjectRow
                  key={x.id}
                  id={x.id}
                  name={x.name}
                  runs={x.runs.map((r) => ({ id: r.id, name: r.template.name }))}
                  labels={{ rename: t("rename"), remove: t("delete"), save: t("saveChanges"), close: t("close"), confirm: t("confirmDeleteProject", { name: x.name }), errConflict: t("errConflict"), errInvalid: t("errInvalid") }}
                />
              ))}
            </ul>
          )}
          <TargetsForm action={addTargetsAction} labels={{ title: t("addTargets"), help: t("addTargetsHelp"), add: t("add"), error: t("errInvalid"), duplicates: t("duplicates", { names: "{names}" }) }} />
        </section>
      </div>
    </>
  );
}
