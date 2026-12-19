import { redirect } from "next/navigation";
import { needsSetup } from "../../server/auth";
import { db } from "../../server/db";
import { getT } from "../../server/session";
import { setupAction } from "../actions";
import { AuthForm } from "../AuthForm";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (!(await needsSetup(db))) redirect("/login");
  const { t } = await getT();
  return (
    <main className="center">
      <h1>{t("appName")}</h1>
      <h2>{t("setupTitle")}</h2>
      <p className="muted">{t("setupHelp")}</p>
      <AuthForm
        action={setupAction}
        newPassword
        labels={{
          email: t("email"), password: t("password"), passwordHint: t("passwordHint"), submit: t("create"),
          errors: { errInvalid: t("errInvalid"), errSetupClosed: t("errSetupClosed") },
        }}
      />
    </main>
  );
}
