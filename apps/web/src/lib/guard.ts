// Planrail 에는 로그인이 없다. 앞단(리버스 프록시)에서 막고, 공유 링크 경로(/s/…)만 열어 두는 구성을 전제로 한다.
// 그래서 앱이 스스로 지켜야 하는 것이 두 가지다.
//  1. /s/… 는 읽기만 받는다. 서버 동작은 아무 페이지 주소로나 POST 할 수 있어서, 안 막으면 링크를 받은 사람이 관리 동작을 부를 수 있다.
//  2. 그 밖의 경로는 아는 호스트 이름으로 온 요청만 받는다(DNS 리바인딩으로 남의 웹페이지가 내 localhost 를 읽는 것을 막는다).

export type GuardInput = { pathname: string; method: string; host: string | null; hasActionHeader: boolean };
export type GuardEnv = { publicUrl?: string; allowedHosts?: string };

const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

function hostname(host: string): string {
  const h = host.toLowerCase();
  // 대괄호 없는 IPv6 주소는 콜론이 둘 이상이다. 포트로 착각해 자르지 않고 Host 헤더 표기([…])로 맞춘다.
  if (!h.startsWith("[") && h.split(":").length > 2) return `[${h}]`;
  return h.replace(/:\d+$/, "");
}

export function allowedHostnames(env: GuardEnv): Set<string> {
  const out = new Set(LOCAL);
  if (env.publicUrl) {
    try {
      out.add(new URL(env.publicUrl).hostname.toLowerCase());
    } catch {
      // 잘못 적은 주소는 무시한다. 그러면 localhost 만 허용되어 «닫힌 쪽»으로 실패한다.
    }
  }
  for (const h of (env.allowedHosts ?? "").split(",")) if (h.trim()) out.add(hostname(h.trim()));
  return out;
}

/** 거절해야 하면 상태 코드, 통과면 null. */
export function guard(input: GuardInput, env: GuardEnv): 405 | 421 | null {
  if (input.pathname === "/s" || input.pathname.startsWith("/s/")) {
    const readOnly = (input.method === "GET" || input.method === "HEAD") && !input.hasActionHeader;
    return readOnly ? null : 405;
  }
  if (!input.host || !allowedHostnames(env).has(hostname(input.host))) return 421;
  return null;
}
