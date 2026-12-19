import { getT } from "../../../../server/web";
import { templateFormLabels } from "./labels";
import { TemplateForm } from "./TemplateForm";

export default async function NewTemplate() {
  const { t, locale } = await getT();
  return (
    <>
      <h1>{t("newTemplate")}</h1>
      <TemplateForm labels={templateFormLabels(locale)} />
    </>
  );
}
