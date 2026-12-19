import { redirect } from "next/navigation";
import { needsSetup } from "../../server/auth";
import { db } from "../../server/db";
import { currentUser, getT } from "../../server/session";
import { loginAction } from "../actions";
import { AuthForm } from "../AuthForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await needsSetup(db)) redirect("/setup");
  if (await currentUser()) redirect("/");
  const { t } = await getT();
  return (
    <main className="center">
      <h1>{t("appName")}</h1>
      <h2>{t("loginTitle")}</h2>
      <AuthForm
        action={loginAction}
        newPassword={false}
        labels={{ email: t("email"), password: t("password"), passwordHint: "", submit: t("signIn"), errors: { errBadLogin: t("errBadLogin"), errLocked: t("errLocked") } }}
      />
    </main>
  );
}
