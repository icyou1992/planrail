import { notFound } from "next/navigation";
import type { SplitSpec } from "@planrail/schedule";
import { db } from "../../../../server/db";
import { listTargets, parseWorkDays, previewTemplate } from "../../../../server/templates";
import { getT } from "../../../../server/web";
import { assignAction, deleteTemplateAction } from "../../../actions";
import { DeleteButton } from "../../../ui";
import { WorkDays } from "../../../WorkDays";
import { templateFormLabels } from "../new/labels";
import { TemplateForm } from "../new/TemplateForm";
import { AssignForm } from "./AssignForm";

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const tpl = await db.template.findUnique({ where: { id }, include: { _count: { select: { runs: true } } } });
  if (!tpl) notFound();
  const { t, locale } = await getT();
  const targets = await listTargets(db);
  const split = JSON.parse(tpl.splitJson) as SplitSpec;
  const units = previewTemplate(tpl.outlineText, split).units;
  const keys = ["startDate", "endDate", "holidays", "assign", "targets", "errInvalid", "errNotFound", "errConflict", "noTargets", "applyAgain", "selectAll"] as const;
  return (
    <>
      <h1>{tpl.name}</h1>
      <p className="muted">{t("unitsPreview", { n: units.length })}</p>
      <ol className="list">{units.map((u) => <li key={u.id}>{u.title}</li>)}</ol>
      <h2>{t("assignTitle")}</h2>
      <AssignForm action={assignAction} templateId={tpl.id} targets={targets.map((x) => ({ id: x.id, name: x.name }))} labels={Object.fromEntries(keys.map((k) => [k, t(k)]))}>
        <WorkDays locale={locale} legend={t("workDays")} selected={parseWorkDays(tpl.workDays)} />
      </AssignForm>
      <details className="card">
        <summary>{t("editTemplate")}</summary>
        <p className="muted">{t("editTemplateHelp")}</p>
        <TemplateForm labels={templateFormLabels(locale)} initial={{ id: tpl.id, name: tpl.name, outlineText: tpl.outlineText, split }} />
      </details>
      <DeleteButton action={deleteTemplateAction} id={tpl.id} confirm={t("confirmDeleteTemplate", { n: tpl._count.runs })} label={t("delete")} to="/manage" errorText={t("errInvalid")} />
    </>
  );
}
