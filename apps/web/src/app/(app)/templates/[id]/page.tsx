import { notFound } from "next/navigation";
import { db } from "../../../../server/db";
import { listTargets } from "../../../../server/templates";
import { previewTemplate } from "../../../../server/templates";
import { getT } from "../../../../server/session";
import type { SplitSpec } from "@planrail/schedule";
import { assignAction } from "../../../actions";
import { AssignForm } from "./AssignForm";

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const tpl = await db.template.findUnique({ where: { id } });
  if (!tpl) notFound();
  const { t } = await getT();
  const targets = await listTargets(db);
  const units = previewTemplate(tpl.outlineText, JSON.parse(tpl.splitJson) as SplitSpec).units;
  const keys = ["startDate", "endDate", "holidays", "assign", "targets", "errInvalid", "errNotFound", "errConflict", "noTargets"] as const;
  return (
    <>
      <h1>{tpl.name}</h1>
      <p className="muted">{t("unitsPreview", { n: units.length })}</p>
      <ol className="list">{units.map((u) => <li key={u.id}>{u.title}</li>)}</ol>
      <h2>{t("assignTitle")}</h2>
      <AssignForm action={assignAction} templateId={tpl.id} targets={targets.map((x) => ({ id: x.id, name: x.name }))} labels={Object.fromEntries(keys.map((k) => [k, t(k)]))} />
    </>
  );
}
