import { getT } from "../server/session";

// 없는 주소, 없는/폐기/만료 링크가 모두 이 같은 화면이다 — 이유를 구분해 알려 주지 않는다.
export default async function NotFound() {
  const { t } = await getT();
  return (
    <main className="center">
      <h1>{t("notFoundTitle")}</h1>
      <p className="muted">{t("notFoundBody")}</p>
    </main>
  );
}
