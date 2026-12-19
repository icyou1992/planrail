import Link from "next/link";
import type { ReactNode } from "react";
import { getT } from "../../server/web";
import { setLanguageAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { t, locale } = await getT();
  return (
    <>
      <header className="nav">
        <strong>{t("appName")}</strong>
        <Link href="/">{t("navTimeline")}</Link>
        <Link href="/manage">{t("navManage")}</Link>
        <span className="spacer" />
        <form action={setLanguageAction}>
          <input type="hidden" name="lang" value={locale === "ko" ? "en" : "ko"} />
          <button type="submit" className="link" data-testid="language">{locale === "ko" ? "English" : "한국어"}</button>
        </form>
      </header>
      <main className="page">{children}</main>
    </>
  );
}
