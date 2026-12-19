// Planrail 화면 시험. Playwright 는 상위 디렉터리 탐색으로 잡힌다. 실행: e2e/run.sh (새 DB·운영 빌드)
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
  try { await fn(); results.push(true); console.log("PASS", name); }
  catch (e) { results.push(false); console.log("FAIL", name, "\n ", e.message.split("\n").slice(0, 8).join("\n  ")); process.exitCode = 1; }
};

const anon = await request.newContext({ baseURL: BASE, maxRedirects: 0 });
const browser = await chromium.launch();
const ctx = await browser.newContext({ baseURL: BASE, locale: "en-US", viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
let confirms = 0;
page.on("dialog", (d) => { confirms += 1; d.accept(); });

const bar = (t, u) => page.getByTestId(`bar-${t}-${u}`);
const attr = (t, u, a) => bar(t, u).getAttribute(a);
const waitAttr = (t, u, a, v) => page.waitForFunction(([id, a2, v2]) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute(a2) === v2, [`bar-${t}-${u}`, a, v]);
const dragBy = async (locator, days) => {
  const box = await locator.boundingBox();
  const x = box.x + Math.min(10, box.width / 2);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + days * 26, y, { steps: 6 });
  await page.mouse.up();
};

let shareUrl = "";
let adminPostActionId = "";

await step("reachability: every page answers, unknown link and unknown page are 404", async () => {
  for (const p of ["/", "/timeline", "/templates/new", "/api/health"]) assert.equal((await anon.get(p)).status(), 200, p);
  for (const p of ["/s/" + "A".repeat(43), "/definitely-not-a-page", "/runs/nope", "/templates/nope", "/login", "/setup"]) assert.equal((await anon.get(p)).status(), 404, p);
});

await step("request guard: share paths are read-only and unknown host names are refused", async () => {
  const path = "/s/" + "A".repeat(43);
  assert.equal((await anon.post(path, { data: "x" })).status(), 405);
  assert.equal((await anon.get(path, { headers: { "next-action": "abc" } })).status(), 405);
  assert.equal((await anon.get("/", { headers: { host: "evil.example" } })).status(), 421);
  assert.equal((await anon.get("/timeline", { headers: { host: "evil.example:3100" } })).status(), 421);
});

await step("add projects; a duplicate name is skipped and reported", async () => {
  await page.goto("/");
  await page.fill('textarea[name="names"]', TARGETS.join("\n"));
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByTestId("project-Hooli").waitFor();
  await page.fill('textarea[name="names"]', "acme");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("Already exists, skipped: acme").waitFor();
  assert.equal(await page.locator('[data-testid^="project-"]').count(), 5);
});

await step("make a project template with preview, apply it to all five", async () => {
  await page.goto("/templates/new");
  await page.fill('input[name="name"]', TEMPLATE);
  await page.fill('textarea[name="outline"]', OUTLINE);
  await page.selectOption("select", "2");
  await page.getByRole("button", { name: "Preview" }).click();
  assert.match(await page.getByTestId("preview").innerText(), /4 work packages/);
  await page.getByRole("button", { name: "Save template" }).click();
  await page.waitForURL(/\/templates\/(?!new)[^/]+$/);
  page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) adminPostActionId = r.headers()["next-action"]; });
  await page.getByRole("button", { name: "Select all" }).click();
  await page.fill('input[name="startDate"]', "2026-12-21");
  await page.fill('input[name="endDate"]', "2027-01-15");
  await page.getByRole("button", { name: "Apply template", exact: true }).click();
  await page.waitForURL(/\/timeline/);
  await page.locator('[data-testid^="row-"]').first().waitFor();
  assert.equal(await page.locator('[data-testid^="row-"]').count(), 5);
  assert.equal(await attr("Acme", "u2", "data-start"), "2026-12-28");
});

await step("drag moves a bar and later ones for that project only; survives reload; undo restores", async () => {
  await dragBy(bar("Acme", "u2"), 2);
  await waitAttr("Acme", "u2", "data-start", "2026-12-30");
  assert.equal(await attr("Acme", "u3", "data-start"), "2027-01-06");
  assert.equal(await attr("Globex", "u2", "data-start"), "2026-12-28");
  assert.ok(await page.getByTestId("hatch-Acme-u4").count() > 0);
  await page.screenshot({ path: `${SHOTS}/gantt-dragged.png` });
  await page.getByRole("button", { name: "Undo" }).click();
  await waitAttr("Acme", "u2", "data-start", "2026-12-28");
  assert.equal(await attr("Acme", "u4", "data-start"), "2027-01-11");
  await dragBy(bar("Acme", "u2"), 2);
  await waitAttr("Acme", "u2", "data-start", "2026-12-30");
  await page.reload();
  assert.equal(await attr("Acme", "u2", "data-start"), "2026-12-30");
});

await step("dragging a Monday bar onto the weekend pulls it to Friday; keyboard moves one working day", async () => {
  await dragBy(bar("Globex", "u2"), -1);
  await waitAttr("Globex", "u2", "data-start", "2026-12-25");
  await bar("Globex", "u2").focus();
  await page.keyboard.press("ArrowRight");
  await waitAttr("Globex", "u2", "data-start", "2026-12-28");
});

await step("drag the right edge to change the due date; 'move later too' off moves only one bar", async () => {
  await page.getByLabel("Move later work packages too").uncheck();
  await dragBy(page.getByTestId("grip-Initech-u1"), 4);
  await waitAttr("Initech", "u1", "data-due", "2026-12-29");
  assert.equal(await attr("Initech", "u2", "data-start"), "2026-12-28");
  await dragBy(bar("Initech", "u3"), 1);
  await waitAttr("Initech", "u3", "data-start", "2027-01-05");
  assert.equal(await attr("Initech", "u4", "data-start"), "2027-01-11");
  await page.getByLabel("Move later work packages too").check();
});

await step("click a bar to edit: rename, set dates, lock; a locked bar does not drag", async () => {
  await bar("Umbrella", "u2").click();
  const panel = page.getByTestId("edit-panel");
  await panel.locator('input[name="title"]').fill("Config (custom)");
  await panel.locator('input[name="dueDate"]').fill("2026-12-30");
  await panel.locator('input[name="locked"]').check();
  await panel.getByRole("button", { name: "Save" }).click();
  await panel.waitFor({ state: "hidden" });
  await waitAttr("Umbrella", "u2", "data-due", "2026-12-30");
  assert.match(await bar("Umbrella", "u2").innerText(), /🔒 Config \(custom\)/);
  await dragBy(bar("Umbrella", "u2"), 3);
  await page.waitForTimeout(600);
  assert.equal(await attr("Umbrella", "u2", "data-start"), "2026-12-28");
});

await step("add a work package after another and delete it from the panel", async () => {
  await bar("Umbrella", "u1").click();
  const panel = page.getByTestId("edit-panel");
  await panel.locator('input[name="newTitle"]').fill("Extra step");
  await panel.getByRole("button", { name: "+" }).click();
  await panel.waitFor({ state: "hidden" });
  const extra = page.getByRole("button", { name: /Umbrella: Extra step/ });
  await extra.waitFor();
  await extra.click();
  await panel.getByRole("button", { name: "Delete" }).click();
  await extra.waitFor({ state: "detached" });
});

await step("search, week zoom, hide finished", async () => {
  await page.getByRole("searchbox").fill("glob");
  assert.equal(await page.locator('[data-testid^="row-"]').count(), 1);
  await page.getByRole("searchbox").fill("zzz");
  await page.getByText("Nothing matches.").waitFor();
  await page.getByRole("searchbox").fill("");
  const wide = (await bar("Acme", "u1").boundingBox()).width;
  await page.getByRole("button", { name: "Weeks" }).click();
  assert.ok((await bar("Acme", "u1").boundingBox()).width < wide / 2);
  await page.screenshot({ path: `${SHOTS}/gantt-weeks.png` });
  await page.getByRole("button", { name: "Days" }).click();
  await page.getByRole("button", { name: "Today" }).click();
});

await step("schedule page: tick, note, change dates, add a work package", async () => {
  await page.getByRole("link", { name: "Hooli" }).click();
  await page.waitForURL(/\/runs\//);
  await page.getByLabel("Done: Requirements").check();
  await page.waitForFunction(() => document.body.innerText.includes("25% done"));
  await page.fill('textarea[name="note"]', NOTE);
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByText("Saved.").waitFor();
  await page.locator('input[name="endDate"]').fill("2027-01-29");
  await page.locator("form", { has: page.locator('input[name="endDate"]') }).getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => document.body.innerText.includes("2026-12-21 → 2027-01-29"));
  assert.match(await page.locator(".checklist").innerText(), /Go-live\s+[^\n]*2027-01-29/);
  assert.match(await page.locator(".checklist").innerText(), /Requirements\s+2026-12-21 → 2026-12-25/, "done item keeps its dates");
  // 요일을 끄고 저장해도 화면의 체크가 되돌아가지 않아야 한다(폼 자동 초기화 회귀 검사)
  const friday = page.getByLabel("Fri");
  await friday.uncheck();
  await page.locator("form", { has: page.locator('input[name="endDate"]') }).getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(1200);
  assert.equal(await friday.isChecked(), false, "weekday stays unchecked after save");
  await page.reload();
  assert.equal(await page.getByLabel("Fri").isChecked(), false);
  await page.fill('input[name="newWorkPackage"]', "Retro");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Done: Retro").waitFor();
});

await step("share link: created once, shows progress only, locked down headers", async () => {
  await page.fill('input[name="label"]', "for the customer");
  await page.getByRole("button", { name: "Create link" }).click();
  shareUrl = await page.getByLabel("share url").inputValue();
  assert.match(shareUrl, /\/s\/[A-Za-z0-9_-]{43}$/);
  const res = await anon.get(new URL(shareUrl).pathname);
  assert.equal(res.status(), 200);
  const body = await res.text();
  for (const secret of [NOTE, TEMPLATE, "Acme", "Globex", "Initech", "Umbrella", "for the customer", "Done:", "Save note"]) assert.ok(!body.includes(secret), `leaked: ${secret}`);
  assert.ok(body.includes("Hooli") && body.includes("Requirements"));
  const h = res.headers();
  assert.match(h["cache-control"] ?? "", /no-store/);
  assert.match(h["x-robots-tag"] ?? "", /noindex/);
  assert.equal(h["referrer-policy"], "no-referrer");
});

await step("a link holder cannot call an admin action through the share path", async () => {
  assert.match(adminPostActionId, /^[0-9a-f]{20,}$/);
  const r = await anon.post(new URL(shareUrl).pathname, { headers: { "next-action": adminPostActionId, "content-type": "text/plain;charset=UTF-8" }, data: "[]" });
  assert.equal(r.status(), 405);
});

await step("revoked link is a 404", async () => {
  await page.getByRole("button", { name: "Revoke" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="link-row"]')?.getAttribute("data-status") === "revoked");
  assert.equal((await anon.get(new URL(shareUrl).pathname)).status(), 404);
});

await step("delete a schedule, rename and delete a project, edit and delete the template (with confirmation)", async () => {
  const before = confirms;
  await page.getByRole("button", { name: "Delete schedule" }).click();
  await page.waitForURL(/\/timeline/);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid^="row-"]').length === 4);
  await page.goto("/");
  const acme = page.getByTestId("project-Acme");
  await acme.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Rename").fill("Globex");
  await page.getByRole("button", { name: "Save" }).click();
  await page.locator('[role="alert"].error').waitFor();
  await page.getByLabel("Rename").fill("Acme Corp");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByTestId("project-Acme Corp").waitFor();
  await page.getByTestId("project-Initech").getByRole("button", { name: "Delete" }).click();
  await page.getByTestId("project-Initech").waitFor({ state: "detached" });
  await page.getByRole("link", { name: TEMPLATE }).first().click();
  await page.getByText("Edit template").click();
  await page.fill('input[name="name"]', "Onboarding v2");
  await page.getByRole("button", { name: "Save template" }).click();
  await page.getByRole("heading", { name: "Onboarding v2" }).waitFor();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForURL(`${BASE}/`);
  await page.getByText("No project templates yet.").waitFor();
  assert.equal(confirms - before, 3);
});

await step("language button switches to Korean and back", async () => {
  await page.getByTestId("language").click();
  await page.getByRole("link", { name: "간트 차트" }).waitFor();
  await page.getByTestId("language").click();
  await page.getByRole("link", { name: "Gantt chart" }).waitFor();
});

await step("phone: a swipe on a bar does not move it, tapping opens the editor", async () => {
  await page.goto("/templates/new");
  await page.fill('input[name="name"]', "Phone");
  await page.fill('textarea[name="outline"]', "1. One\n2. Two");
  await page.getByRole("button", { name: "Save template" }).click();
  await page.waitForURL(/\/templates\/(?!new)[^/]+$/);
  await page.getByRole("button", { name: "Select all" }).click();
  await page.fill('input[name="startDate"]', "2026-12-21");
  await page.fill('input[name="endDate"]', "2027-01-01");
  await page.getByRole("button", { name: "Apply template", exact: true }).click();
  await page.waitForURL(/\/timeline/);
  const m = await browser.newContext({ baseURL: BASE, locale: "en-US", viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const p = await m.newPage();
  await p.goto("/timeline");
  const first = p.locator('[data-testid^="bar-"]').first();
  await first.waitFor();
  const start = await first.getAttribute("data-start");
  const box = await first.boundingBox();
  const cdp = await m.newCDPSession(p);
  const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: box.y + box.height / 2 }] });
  await touch("touchStart", box.x + 20);
  for (let i = 1; i <= 6; i++) await touch("touchMove", box.x + 20 - i * 15);
  await touch("touchEnd", 0);
  await p.waitForTimeout(700);
  assert.equal(await first.getAttribute("data-start"), start, "swipe must not reschedule");
  await first.tap();
  await p.getByTestId("edit-panel").waitFor();
  await p.screenshot({ path: `${SHOTS}/phone-edit.png` });
  await m.close();
});

await step("no unexpected console errors", async () => {
  assert.deepEqual(consoleErrors.filter((e) => !/Failed to load resource.*(40[45]|421)/.test(e)), []);
});

await browser.close();
await anon.dispose();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
