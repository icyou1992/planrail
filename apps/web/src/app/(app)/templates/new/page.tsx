import { getT } from "../../../../server/session";
import { TemplateForm } from "./TemplateForm";

export default async function NewTemplate() {
  const { t } = await getT();
  const keys = ["templateName", "outline", "outlineHelp", "splitMode", "splitLevel", "splitEqual", "level1", "level2", "level3", "parts", "preview", "save", "errInvalid", "errEmptyOutline", "errUnauthorized", "errNotFound", "errConflict"] as const;
  const labels = Object.fromEntries(keys.map((k) => [k, t(k)]));
  return (
    <>
      <h1>{t("newTemplate")}</h1>
      <TemplateForm labels={labels} unitsLabel={t("unitsPreview", { n: 0 })} />
    </>
  );
}
