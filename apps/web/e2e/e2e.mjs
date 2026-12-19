// Planrail R2 e2e. Playwright 는 워크스페이스 공용(tools/pw)을 상위 디렉터리 탐색으로 잡는다.
// 실행: e2e/run.sh (새 DB·운영 빌드로 서버를 띄우고, 끝나면 내린다)
import { chromium, request } from "playwright";
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:3100";
const SHOTS = process.env.SHOTS ?? ".";
const NOTE = "SENTINEL-NOTE-7Q2";
const TEMPLATE = "SENTINEL-TEMPLATE-3M8";
const TARGETS = ["Acme", "Globex", "Initech", "Umbrella", "Hooli"];
const OUTLINE = "1. Kickoff\n1.1 Requirements\n1.2 Configuration\n2. Review\n2.1 Training\n2.2 Go-live";
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(["PASS", name]); console.log("PASS", name); }
  catch (e) { results.push(["FAIL", name]); console.log("FAIL", name, "\n ", e.message.split("\n").slice(0, 6).join("\n  ")); process.exitCode = 1; }
};

const anon = await request.newContext({ baseURL: BASE, maxRedirects: 0 });
const browser = await chromium.launch();
const ctx = await browser.newContext({ baseURL: BASE, locale: "en-US", viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));

let shareUrl = "";

await step("reachability before setup: health 200, internal routes go to the setup flow, unknown link 404", async () => {
  assert.equal((await anon.get("/api/health")).status(), 200);
  for (const p of ["/", "/timeline", "/templates/new", "/runs/x", "/templates/x"]) {
    const r = await anon.get(p);
    assert.ok([302, 307].includes(r.status()), `${p} -> ${r.status()}`);
    assert.match(r.headers().location ?? "", /\/login$/, p);
  }
  assert.equal((await anon.get("/s/" + "A".repeat(43))).status(), 404);
  assert.equal((await anon.get("/definitely-not-a-page")).status(), 404);
});

await step("first admin: setup works once, then /setup closes", async () => {
  await page.goto("/login");
  assert.match(page.url(), /\/setup$/);
  await page.fill('input[name="email"]', "admin@example.com");
  await page.fill('input[name="password"]', "short");
  await page.click('button[type="submit"]');
  assert.match(page.url(), /\/setup$/, "short password is refused by the browser or server");
  await page.fill('input[name="password"]', "correct horse battery");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/login$/);
  await page.goto("/setup");
  await page.waitForURL(/\/login$/);
});

await step("wrong password is refused, right password signs in", async () => {
  await page.fill('input[name="email"]', "admin@example.com");
  await page.fill('input[name="password"]', "wrong wrong wrong");
  await page.click('button[type="submit"]');
  await page.locator('p[role="alert"]').waitFor();
  assert.match(await page.locator('p[role="alert"]').innerText(), /wrong/i);
  await page.fill('input[name="password"]', "correct horse battery");
  await page.click('button[type="submit"]');
  await page.waitForURL(`${BASE}/`);
  const cookies = await ctx.cookies();
  const session = cookies.find((c) => c.name === "planrail_session");
  assert.ok(session?.httpOnly, "session cookie is httpOnly");
});

await step("add five targets", async () => {
  await page.fill('textarea[name="names"]', TARGETS.join("\n"));
  await page.getByRole("button", { name: "Add", exact: true }).click();
  for (const t of TARGETS) await page.getByText(t, { exact: false }).first().waitFor();
});

await step("paste an outline, preview 4 units, save the template", async () => {
  await page.goto("/templates/new");
  await page.fill('input[name="name"]', TEMPLATE);
  await page.fill('textarea[name="outline"]', OUTLINE);
  await page.selectOption("select", "2");
  await page.getByRole("button", { name: "Preview" }).click();
  const preview = page.getByTestId("preview");
  await preview.waitFor();
  assert.match(await preview.innerText(), /4 work packages/);
  assert.match(await preview.innerText(), /Requirements[\s\S]*Configuration[\s\S]*Training[\s\S]*Go-live/);
  await page.getByRole("button", { name: "Save template" }).click();
  await page.waitForURL(/\/templates\/[^/]+$/);
});

await step("assign to all five targets with a date range", async () => {
  await page.getByRole("button", { name: "✓ all" }).click();
  await page.fill('input[name="startDate"]', "2026-12-21");
  await page.fill('input[name="endDate"]', "2027-01-15");
  await page.getByRole("button", { name: "Apply template", exact: true }).click();
  await page.waitForURL(/\/timeline/);
});

await step("timeline shows five rows with the engine's dates", async () => {
  const rows = page.locator('[data-testid^="row-"]');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 5);
  const bar = page.getByTestId("bar-Acme-u2");
  assert.equal(await bar.getAttribute("data-start"), "2026-12-28");
  assert.equal(await bar.getAttribute("data-due"), "2027-01-01");
  await page.screenshot({ path: `${SHOTS}/timeline-initial.png` });
});

await step("dragging one bar moves it and the later ones for that target only, and it survives reload", async () => {
  const bar = page.getByTestId("bar-Acme-u2");
  const box = await bar.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 10 + 26, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + 10 + 52, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('[data-testid="bar-Acme-u2"]')?.getAttribute("data-start") === "2026-12-30");
  assert.equal(await page.getByTestId("bar-Acme-u3").getAttribute("data-start"), "2027-01-06");
  assert.equal(await page.getByTestId("bar-Globex-u2").getAttribute("data-start"), "2026-12-28", "other targets untouched");
  assert.ok(await page.getByTestId("hatch-Acme-u4").count() > 0, "overflow past the plan end is hatched");
  assert.match(await page.getByRole("status").innerText(), /finish date/i);
  await page.screenshot({ path: `${SHOTS}/timeline-dragged.png` });
  await page.reload();
  assert.equal(await page.getByTestId("bar-Acme-u2").getAttribute("data-start"), "2026-12-30");
});

await step("keyboard: arrow key moves a bar by one working day", async () => {
  const bar = page.getByTestId("bar-Globex-u2");
  await bar.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector('[data-testid="bar-Globex-u2"]')?.getAttribute("data-start") === "2026-12-29");
});

await step("checklist: checking an item updates progress; internal note saved", async () => {
  await page.getByRole("link", { name: "Hooli" }).click();
  await page.waitForURL(/\/runs\//);
  await page.getByLabel("Done: Requirements").check();
  await page.waitForFunction(() => document.body.innerText.includes("25% done"));
  await page.fill('textarea[name="note"]', NOTE);
  await page.getByRole("button", { name: "Save note" }).click();
  await page.waitForTimeout(500);
  await page.reload();
  assert.equal(await page.inputValue('textarea[name="note"]'), NOTE);
  assert.ok(await page.getByLabel("Done: Requirements").isChecked());
});

await step("create a share link; the URL is shown once", async () => {
  await page.fill('input[name="label"]', "for the customer");
  await page.getByRole("button", { name: "Create link" }).click();
  const input = page.getByLabel("share url");
  await input.waitFor();
  shareUrl = await input.inputValue();
  assert.match(shareUrl, /\/s\/[A-Za-z0-9_-]{43}$/);
  await page.reload();
  assert.equal(await page.getByLabel("share url").count(), 0, "token is not shown again");
  assert.ok(!(await page.content()).includes(shareUrl.split("/s/")[1]), "token is nowhere in the page after reload");
});

await step("link boundary: only progress, next due and completed; headers lock down caching/indexing/referrer", async () => {
  const path = new URL(shareUrl).pathname;
  const res = await anon.get(path);
  assert.equal(res.status(), 200);
  const body = await res.text();
  for (const secret of [NOTE, TEMPLATE, "Acme", "Globex", "Initech", "Umbrella", "for the customer", "admin@example.com", "Done:", "Save note"]) {
    assert.ok(!body.includes(secret), `leaked into link page: ${secret}`);
  }
  assert.ok(body.includes("Hooli") && body.includes("Requirements") && body.includes("25%"));
  const h = res.headers();
  assert.match(h["cache-control"] ?? "", /no-store/);
  assert.match(h["x-robots-tag"] ?? "", /noindex/);
  assert.equal(h["referrer-policy"], "no-referrer");
  assert.ok(!h["set-cookie"], "link page sets no cookie");
  assert.match(body, /noindex/, "robots meta present");
  // 링크 화면 렌더 확인(익명 컨텍스트로)
  const anonCtx = await browser.newContext({ baseURL: BASE, locale: "en-US" });
  const p2 = await anonCtx.newPage();
  await p2.goto(shareUrl);
  await p2.getByTestId("share-percent").waitFor();
  assert.match(await p2.getByTestId("share-next").innerText(), /Configuration/);
  await p2.screenshot({ path: `${SHOTS}/share.png` });
  await anonCtx.close();
});

await step("revoked, unknown, malformed and expired-shaped tokens return an identical 404", async () => {
  const path = new URL(shareUrl).pathname;
  await page.getByRole("button", { name: "Revoke" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="link-row"]')?.getAttribute("data-status") === "revoked");
  const probes = [path, "/s/" + "B".repeat(43), "/s/short", "/s/" + "x".repeat(300), "/s/%2e%2e%2f%2e%2e%2fetc"];
  const seen = [];
  for (const p of probes) {
    const r = await anon.get(p);
    // 프레임워크가 «요청받은 주소»를 본문에 되비추므로, 그 주소 조각만 지우고 비교한다.
    const seg = p.split("/s/")[1];
    // 스트리밍 청크 경계(<script> 분할)는 응답마다 달라질 수 있어 경계를 지우고 이어 붙여 비교한다.
    const text = (await r.text())
      .split(seg).join("T").split(encodeURIComponent(seg)).join("T").split(decodeURIComponent(seg)).join("T").split("..%2F..%2Fetc").join("T")
      .replace(/"\]\)<\/script><script>self\.__next_f\.push\(\[1,"/g, "");
    seen.push([r.status(), text, r.headers()["cache-control"]]);
  }
  if (new Set(seen.map((x) => x[1])).size !== 1) { const fs = await import("node:fs"); seen.forEach((x, i) => fs.writeFileSync(`${SHOTS}/404-${i}.txt`, x[1])); }
  for (const s of seen) assert.equal(s[0], 404);
  for (const s of seen) assert.ok(!/revoked|expired/i.test(s[1]), "the page never says why");
  assert.equal(new Set(seen.map((s) => s[1])).size, 1, "bodies identical apart from the echoed address");
  assert.equal(new Set(seen.map((s) => s[2])).size, 1, "cache headers identical");
  assert.match(String(seen[0][2]), /no-store/);
});

await step("after sign-out every internal route redirects to /login", async () => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login$/);
  for (const p of ["/", "/timeline", "/templates/new"]) {
    await page.goto(p);
    assert.match(page.url(), /\/login$/, p);
  }
});

await step("Korean UI via Accept-Language", async () => {
  const kctx = await browser.newContext({ baseURL: BASE, locale: "ko-KR" });
  const kp = await kctx.newPage();
  await kp.goto("/login");
  assert.match(await kp.locator("h2").innerText(), /로그인/);
  await kctx.close();
});

await step("no unexpected console errors", async () => {
  const real = consoleErrors.filter((e) => !/Failed to load resource.*(40[134])/.test(e));
  assert.deepEqual(real, []);
});

await browser.close();
await anon.dispose();
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} passed`);
