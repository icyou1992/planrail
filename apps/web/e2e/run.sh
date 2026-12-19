#!/usr/bin/env bash
# 새 임시 DB + 운영 빌드로 서버를 띄워 e2e 를 돌리고, 끝나면 반드시 내린다(동시 dev 서버 1개 규칙).
set -uo pipefail
cd "$(dirname "$0")/.."
WORK="${E2E_DIR:-$(mktemp -d)/e2e}"
rm -rf "$WORK"; mkdir -p "$WORK/shots"
export DATABASE_URL="file:$WORK/e2e.db" PLANRAIL_INSECURE_COOKIES=1 PORT=3100
pnpm exec prisma migrate deploy >/dev/null || { echo "migrate failed"; exit 2; }
ss -ltn | grep -q ':3100 ' && { echo "port 3100 already in use"; exit 2; }
setsid ./node_modules/.bin/next start -p 3100 -H 127.0.0.1 >"$WORK/server.log" 2>&1 &
SERVER=$!
# 서버는 자기 프로세스 그룹으로 띄웠으니 그룹째 내린다(자식 next-server 가 남지 않게).
trap 'kill -- -$SERVER 2>/dev/null; wait $SERVER 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -fs http://127.0.0.1:3100/api/health >/dev/null && break; sleep 0.5; done
SHOTS="$WORK/shots" node e2e/e2e.mjs
rc=$?
echo "screens: $WORK/shots  server log: $WORK/server.log"
exit $rc
