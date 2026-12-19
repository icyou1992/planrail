import Link from "next/link";
import type { ReactNode } from "react";
import { getT, requireUser } from "../../server/session";
import { logoutAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const { t } = await getT();
  return (
    <>
      <header className="nav">
        <strong>{t("appName")}</strong>
        <Link href="/timeline">{t("navTimeline")}</Link>
        <Link href="/">{t("navTemplates")} · {t("navTargets")}</Link>
        <span className="spacer" />
        <span className="muted">{user.email}</span>
        <form action={logoutAction}>
          <button type="submit" className="link">{t("logout")}</button>
        </form>
      </header>
      <main className="page">{children}</main>
    </>
  );
}
