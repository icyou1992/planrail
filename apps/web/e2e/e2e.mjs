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
const waitAttr = (t, u, a, v) => page.waitForFunction(([id, a2, v2]) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute(a2) === v2, [`bar-${t}-${u}`, a, v]).catch(async (e) => { throw new Error(`${t}-${u} ${a}: want ${v}, got ${await bar(t, u).getAttribute(a)}`); });
const idle = () => page.waitForSelector('.timeline[aria-busy="false"]');
const dragBy = async (locator, days, dayW = 26) => {
  await idle();
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const x = box.x + Math.min(10, box.width / 2);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + days * dayW, y, { steps: 6 });
  await page.mouse.up();
};
const panel = () => page.getByTestId("edit-panel");
const savePanel = async () => { await panel().getByRole("button", { name: "Save" }).click(); await panel().waitFor({ state: "hidden" }); await idle(); };
const links = () => page.locator('[data-testid^="link-Acme-"]');

let shareUrl = "";
let adminPostActionId = "";

await step("reachability: every page answers, the old timeline address redirects, unknown ones are 404", async () => {
  for (const p of ["/", "/manage", "/templates/new", "/api/health"]) assert.equal((await anon.get(p)).status(), 200, p);
  const moved = await anon.get("/timeline");
  assert.equal(moved.status(), 307);
  assert.equal(moved.headers().location, "/");
  for (const p of ["/s/" + "A".repeat(43), "/definitely-not-a-page", "/runs/nope", "/templates/nope", "/login", "/setup"]) assert.equal((await anon.get(p)).status(), 404, p);
});

await step("request guard: share paths are read-only and unknown host names are refused", async () => {
  const path = "/s/" + "A".repeat(43);
  assert.equal((await anon.post(path, { data: "x" })).status(), 405);
  assert.equal((await anon.get(path, { headers: { "next-action": "abc" } })).status(), 405);
  assert.equal((await anon.get("/", { headers: { host: "evil.example" } })).status(), 421);
});

await step("English is the default even for a Korean browser; an empty chart says how to start", async () => {
  const kr = await browser.newContext({ baseURL: BASE, locale: "ko-KR" });
  const p = await kr.newPage();
  await p.goto("/");
  await p.getByRole("heading", { name: "Gantt chart" }).waitFor();
  await p.getByTestId("get-started").waitFor();
  await kr.close();
  await page.goto("/templates/new");
  await page.getByRole("button", { name: "Insert an example" }).click();
  assert.match(await page.locator('textarea[name="outline"]').inputValue(), /Kickoff/);
});

await step("make a three-level template with preview", async () => {
  await page.goto("/templates/new");
  await page.fill('input[name="name"]', TEMPLATE);
  await page.fill('textarea[name="outline"]', OUTLINE);
  await page.getByText("Advanced: how the text is split into work").click();
  await page.selectOption("select", "2");
  await page.getByRole("button", { name: "Preview" }).click();
  assert.match(await page.getByTestId("preview").innerText(), /4 work packages[\s\S]*Kickoff[\s\S]*Requirements[\s\S]*Review[\s\S]*Training/, "preview keeps the phases");
  await page.getByRole("button", { name: "Save template" }).click();
  await page.waitForURL(/\/templates\/(?!new)[^/]+$/);
});

await step("apply it from the chart to new projects: phases, work packages and links appear", async () => {
  page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) adminPostActionId = r.headers()["next-action"]; });
  await page.goto("/");
  assert.equal(await page.locator(".toolbar").count(), 0, "no toolbar on an empty chart");
  await page.getByTestId("get-started").getByRole("button", { name: "Apply template" }).click();
  const dialog = page.getByTestId("apply-dialog");
  await dialog.locator('textarea[name="newNames"]').fill(TARGETS.join("\n"));
  await dialog.locator('input[name="startDate"]').fill("2026-12-21");
  await dialog.locator('input[name="endDate"]').fill("2027-01-15");
  await dialog.getByRole("button", { name: "Apply template" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByTestId("row-Hooli").waitFor();
  assert.equal(await page.locator('[data-testid^="row-"]').count(), 5);
  assert.equal(await attr("Acme", "u2", "data-start"), "2026-12-28");
  assert.equal(await attr("Acme", "p1", "data-due"), "2027-01-01", "phase spans its work packages");
  assert.equal(await links().count(), 3);
  const howto = page.getByTestId("howto");
  assert.equal(await howto.getAttribute("open"), null, "closed until asked");
  await howto.locator("summary").click();
  await page.screenshot({ path: `${SHOTS}/gantt-help.png` });
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-testid="howto"]').open);
  await page.getByTestId("howto").locator("summary").click();
  assert.equal(await page.getByTestId("baseline").count(), 30);
});

await step("drag pushes linked successors in that project only; slip shows; undo restores; survives reload", async () => {
  await dragBy(bar("Acme", "u2"), 2);
  await waitAttr("Acme", "u2", "data-start", "2026-12-30");
  assert.equal(await attr("Acme", "u3", "data-start"), "2027-01-06");
  assert.equal(await attr("Globex", "u2", "data-start"), "2026-12-28");
  assert.ok(await page.getByTestId("hatch").count() > 0);
  assert.match(await page.getByTestId("item-Acme-u2").getByTestId("slip").innerText(), /\+2d/);
  await page.screenshot({ path: `${SHOTS}/gantt-dragged.png` });
  await page.getByRole("button", { name: "Undo" }).click();
  await waitAttr("Acme", "u4", "data-start", "2027-01-11");
  await dragBy(bar("Acme", "u2"), 2);
  await waitAttr("Acme", "u2", "data-start", "2026-12-30");
  await page.reload();
  assert.equal(await attr("Acme", "u2", "data-start"), "2026-12-30");
});

await step("starting before a predecessor finishes turns the link red", async () => {
  await dragBy(bar("Acme", "u4"), -5);
  await waitAttr("Acme", "u4", "data-start", "2027-01-08");
  assert.equal(await page.getByTestId("link-Acme-u3-u4").getAttribute("data-bad"), "true");
  await page.getByText("Starts before what it depends on allows").waitFor();
  await page.getByRole("button", { name: "Undo" }).click();
  await waitAttr("Acme", "u4", "data-start", "2027-01-13");
});

await step("remove a link by clicking the arrow, draw it again from the dot; loops are refused", async () => {
  await idle();
  const before = confirms;
  // 선 위의 실제 좌표를 마우스로 누른다(사용자가 정말 누를 수 있는지)
  const hit = page.getByTestId("link-Globex-u1-u2").locator(".hit");
  await hit.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
  const pt = await hit.evaluate((el) => {
    const m = el.getScreenCTM();
    for (let f = 0.5; f < 1; f += 0.05) {
      const p = el.getPointAtLength(el.getTotalLength() * f).matrixTransform(m);
      if (document.elementFromPoint(p.x, p.y) === el) return { x: p.x, y: p.y };
    }
    return null;
  });
  assert.ok(pt, "the arrow must be clickable somewhere along its path");
  await page.mouse.click(pt.x, pt.y);
  await page.getByTestId("link-Globex-u1-u2").waitFor({ state: "detached" });
  assert.equal(confirms - before, 1);
  const connect = async (from, to) => {
    await idle();
    await bar("Globex", from).hover();
    const dot = await page.getByTestId(`dot-Globex-${from}`).boundingBox();
    const target = await bar("Globex", to).boundingBox();
    await page.mouse.move(dot.x + 4, dot.y + 4);
    await page.mouse.down();
    await page.mouse.move(target.x + 20, target.y + 9, { steps: 8 });
    await page.mouse.up();
  };
  await connect("u1", "u2");
  await page.getByTestId("link-Globex-u1-u2").waitFor({ state: "attached" });
  await page.getByText("Linked.").waitFor();
  await connect("u4", "u1");
  await page.getByText("That link would make a loop.").waitFor();
});

await step("drag the right edge; keyboard moves and resizes one working day", async () => {
  await dragBy(page.getByTestId("grip-Initech-u1"), 4);
  await waitAttr("Initech", "u1", "data-due", "2026-12-29");
  assert.equal(await attr("Initech", "u2", "data-start"), "2026-12-30", "successor pushed");
  await idle();
  await bar("Initech", "u4").focus();
  await page.keyboard.press("ArrowRight");
  await waitAttr("Initech", "u4", "data-start", "2027-01-14");
  await idle();
  await bar("Initech", "u4").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await waitAttr("Initech", "u4", "data-due", "2027-01-21");
});

await step("phase and project bars move everything under them", async () => {
  await dragBy(bar("Hooli", "p2"), 7);
  await waitAttr("Hooli", "u3", "data-start", "2027-01-11");
  assert.equal(await attr("Hooli", "u1", "data-start"), "2026-12-21");
  await idle();
  await page.getByTestId("bar-Hooli").focus();
  await page.keyboard.press("ArrowRight");
  await waitAttr("Hooli", "u1", "data-start", "2026-12-22");
  assert.equal(await attr("Hooli", "u3", "data-start"), "2027-01-12");
});

await step("edit in the panel: rename, progress, lock; a locked bar does not drag", async () => {
  await idle();
  await bar("Umbrella", "u2").click();
  await panel().locator('input[name="title"]').fill("Config (custom)");
  await panel().locator('input[name="progress"]').fill("40");
  await panel().locator('input[name="locked"]').check();
  await savePanel();
  await page.getByTestId("item-Umbrella-u2").getByText("40%").waitFor();
  assert.match(await bar("Umbrella", "u2").innerText(), /🔒 Config \(custom\)/);
  await dragBy(bar("Umbrella", "u2"), 3);
  await page.waitForTimeout(600);
  assert.equal(await attr("Umbrella", "u2", "data-start"), "2026-12-28");
});

await step("add a milestone and a phase from the chart, set a dependency in the panel, delete them", async () => {
  await idle();
  await page.getByRole("button", { name: "Add: Umbrella" }).click();
  await panel().locator('select[name="kind"]').selectOption("milestone");
  await panel().locator('input[name="title"]').fill("Sign-off");
  await panel().locator('input[name="startDate"]').fill("2027-01-18");
  await panel().getByRole("button", { name: "Add" }).click();
  await panel().waitFor({ state: "hidden" });
  const ms = page.getByRole("button", { name: /Umbrella: Sign-off/ });
  await ms.waitFor();
  await idle();
  await ms.click();
  await panel().getByLabel("Choose a work package…").selectOption({ label: "Go-live" });
  await panel().getByTestId("predecessors").getByRole("button", { name: "Add" }).click();
  await panel().getByRole("button", { name: "Remove" }).waitFor();
  await panel().getByRole("button", { name: "Close" }).click();
  assert.equal(await page.locator('[data-testid^="link-Umbrella-"]').count(), 4);

  await page.getByRole("button", { name: "Add: Umbrella" }).click();
  await panel().locator('select[name="kind"]').selectOption("phase");
  await panel().locator('input[name="title"]').fill("Wrap up");
  await panel().getByRole("button", { name: "Add" }).click();
  await panel().waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Add: Wrap up" }).click();
  await panel().locator('input[name="title"]').fill("Retro");
  await panel().getByRole("button", { name: "Add" }).click();
  await panel().waitFor({ state: "hidden" });
  await page.getByRole("button", { name: /Umbrella: Retro/ }).waitFor();
  await idle();
  await page.getByRole("button", { name: "Wrap up", exact: true }).click();
  await panel().getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: /Umbrella: Retro/ }).waitFor({ state: "detached" });
});

await step("adding a predecessor in the panel then saving keeps the pushed dates", async () => {
  await idle();
  await bar("Globex", "u4").click();
  const was = await panel().locator('input[name="startDate"]').inputValue();
  await panel().getByTestId("predecessors").getByLabel("Gap (working days)").last().fill("30");
  await panel().getByLabel("Choose a work package…").selectOption({ label: "Requirements" });
  await panel().getByTestId("predecessors").getByRole("button", { name: "Add" }).click();
  await page.waitForFunction((v) => document.querySelector('[data-testid="edit-panel"] input[name="startDate"]')?.value !== v, was);
  const pushed = await panel().locator('input[name="startDate"]').inputValue();
  await savePanel();
  assert.equal(await attr("Globex", "u4", "data-start"), pushed, "saving must not undo the push");
});

await step("an empty phase offers no start date, and a second schedule for the same project draws its own links", async () => {
  await idle();
  await page.getByRole("button", { name: "Add: Globex" }).click();
  await panel().locator('select[name="kind"]').selectOption("phase");
  await panel().locator('input[name="title"]').fill("Empty");
  await panel().getByRole("button", { name: "Add" }).click();
  await panel().waitFor({ state: "hidden" });
  await idle();
  await page.getByRole("button", { name: "Empty", exact: true }).click();
  assert.equal(await panel().locator('input[name="startDate"]').count(), 0);
  await panel().getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Empty", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Apply template", exact: true }).click();
  const dialog = page.getByTestId("apply-dialog");
  await dialog.getByLabel("Globex").check();
  await dialog.locator('input[name="startDate"]').fill("2027-02-01");
  await dialog.locator('input[name="endDate"]').fill("2027-02-26");
  await dialog.getByLabel("Apply again to projects").check();
  await dialog.getByRole("button", { name: "Apply template" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="row-Globex"]').length === 2);
  await page.getByRole("button", { name: "Expand all" }).click();
  assert.ok(await page.locator('[data-testid="link-Globex-u2-u3"]').count() === 2);
  await page.getByRole("link", { name: "Globex" }).last().click();
  await page.waitForURL(/\/runs\//);
  await page.getByRole("button", { name: "Delete schedule" }).click();
  await page.waitForURL(`${BASE}/`);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="row-Globex"]').length === 1);
});

await step("collapse, search, week zoom, hide baseline, today", async () => {
  await idle();
  await page.getByRole("button", { name: "Collapse all" }).click();
  assert.equal(await page.locator('[data-testid^="item-"]').count(), 0);
  await page.getByRole("button", { name: "Expand or collapse: Acme" }).click();
  assert.ok(await page.locator('[data-testid^="item-Acme-"]').count() >= 6);
  await page.getByRole("button", { name: "Expand all" }).click();
  await page.getByRole("searchbox").fill("glob");
  assert.equal(await page.locator('[data-testid^="row-"]').count(), 1);
  await page.getByRole("searchbox").fill("sign-off");
  assert.equal(await page.locator('[data-testid^="row-"]').count(), 1);
  await page.getByRole("searchbox").fill("zzz");
  await page.getByText("Nothing matches.").waitFor();
  await page.getByRole("searchbox").fill("");
  const wide = (await bar("Acme", "u1").boundingBox()).width;
  await page.getByRole("button", { name: "Weeks" }).click();
  assert.ok((await bar("Acme", "u1").boundingBox()).width < wide / 2);
  await page.screenshot({ path: `${SHOTS}/gantt-weeks.png` });
  await page.getByRole("button", { name: "Days" }).click();
  await page.getByLabel("Show original plan").uncheck();
  assert.equal(await page.getByTestId("baseline").count(), 0);
  await page.getByLabel("Show original plan").check();
  await page.getByRole("button", { name: "Today" }).click();
});

await step("project page: note, weekdays stay as set, new finish date, rebaseline", async () => {
  await page.getByRole("link", { name: "Hooli" }).click();
  await page.waitForURL(/\/runs\//);
  await page.fill('textarea[name="note"]', NOTE);
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByText("Saved.").first().waitFor();
  const settings = page.locator("form", { has: page.locator('input[name="endDate"]') });
  await page.locator('input[name="endDate"]').fill("2027-01-29");
  await page.getByLabel("Fri").uncheck();
  await settings.getByRole("button", { name: "Save" }).click();
  await settings.getByText("Saved.").waitFor();
  assert.equal(await page.getByLabel("Fri").isChecked(), false);
  await page.reload();
  assert.equal(await page.getByLabel("Fri").isChecked(), false);
  await page.getByRole("button", { name: "Set current dates as original plan" }).click();
  await page.getByText("Saved.").waitFor();
  await page.getByRole("link", { name: "Open in Gantt chart" }).click();
  await page.waitForURL(/\/\?run=/);
  await page.getByTestId("item-Hooli-u1").waitFor();
  assert.equal(await page.getByTestId("item-Acme-u1").count(), 0, "only the chosen project is open");
  assert.equal(await page.getByTestId("item-Hooli-u1").getByTestId("slip").count(), 0);
  await page.goBack();
});

await step("share link: read-only chart and list, no internal data, locked down headers", async () => {
  await page.goto("/");
  await page.getByRole("link", { name: "Hooli" }).click();
  await page.waitForURL(/\/runs\//);
  await page.fill('input[name="label"]', "for the customer");
  await page.getByRole("button", { name: "Create link" }).click();
  shareUrl = await page.getByLabel("share url").inputValue();
  assert.match(shareUrl, /\/s\/[A-Za-z0-9_-]{43}$/);
  const res = await anon.get(new URL(shareUrl).pathname);
  assert.equal(res.status(), 200);
  const body = await res.text();
  for (const secret of [NOTE, TEMPLATE, "Acme", "Globex", "Initech", "Umbrella", "for the customer", "Save note", "Sign-off", "Config (custom)"]) assert.ok(!body.includes(secret), `leaked: ${secret}`);
  assert.ok(body.includes("Hooli") && body.includes("Requirements"));
  const h = res.headers();
  assert.match(h["cache-control"] ?? "", /no-store/);
  assert.match(h["x-robots-tag"] ?? "", /noindex/);
  assert.equal(h["referrer-policy"], "no-referrer");
  const viewer = await browser.newContext({ baseURL: BASE, locale: "en-US", viewport: { width: 1200, height: 800 } });
  const v = await viewer.newPage();
  v.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  await v.goto(shareUrl);
  await v.getByTestId("share-gantt").waitFor();
  assert.equal(await v.getByTestId("baseline").count(), 0);
  assert.equal(await v.locator("button, input, a").count(), 0, "read only");
  await v.waitForTimeout(400);
  assert.ok(await v.getByTestId("share-gantt").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "the whole schedule fits without sideways scrolling");
  const summary = await v.getByTestId("share-percent").innerText();
  const lastDue = (await v.getByTestId("share-list").innerText()).match(/→ \d{4}-\d\d-\d\d/g).map((x) => x.slice(2)).sort().at(-1);
  assert.ok(summary.match(/→ (\d{4}-\d\d-\d\d)/)[1] >= lastDue, `summary must not end before the work does (${lastDue}): ${summary}`);
  await v.screenshot({ path: `${SHOTS}/share.png`, fullPage: true });
  await v.setViewportSize({ width: 390, height: 780 });
  assert.equal(await v.getByTestId("share-gantt").isVisible(), false);
  assert.ok(await v.getByTestId("share-list").isVisible());
  await v.screenshot({ path: `${SHOTS}/share-phone.png`, fullPage: true });
  await viewer.close();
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
  await page.waitForURL(`${BASE}/`);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid^="row-"]').length === 4);
  await page.goto("/manage");
  const acme = page.getByTestId("project-Acme");
  await acme.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Rename").fill("Globex");
  await page.getByRole("button", { name: "Save" }).click();
  await page.locator('[role="alert"].error').waitFor();
  await page.getByLabel("Rename").fill("Acme Corp");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByTestId("project-Acme Corp").waitFor();
  await page.fill('textarea[name="names"]', "globex");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("Already exists, skipped: globex").waitFor();
  await page.getByTestId("project-Initech").getByRole("button", { name: "Delete" }).click();
  await page.getByTestId("project-Initech").waitFor({ state: "detached" });
  await page.getByRole("link", { name: TEMPLATE }).first().click();
  await page.getByText("Edit template").click();
  await page.fill('input[name="name"]', "Onboarding v2");
  await page.getByRole("button", { name: "Save template" }).click();
  await page.getByRole("heading", { name: "Onboarding v2" }).waitFor();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForURL(`${BASE}/manage`);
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
  await page.waitForURL(/\/\?applied=/);
  const m = await browser.newContext({ baseURL: BASE, locale: "en-US", viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const p = await m.newPage();
  await p.goto("/");
  const first = p.locator('[data-testid^="item-"] .tl-bar').first();
  await first.waitFor();
  const start = await first.getAttribute("data-start");
  await first.scrollIntoViewIfNeeded();
  const box = await first.boundingBox();
  const cdp = await m.newCDPSession(p);
  const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: box.y + box.height / 2 }] });
  await touch("touchStart", box.x + 20);
  for (let i = 1; i <= 6; i++) await touch("touchMove", box.x + 20 - i * 15);
  await touch("touchEnd", 0);
  await p.waitForTimeout(700);
  assert.equal(await first.getAttribute("data-start"), start, "swipe must not reschedule");
  await p.screenshot({ path: `${SHOTS}/phone-gantt.png` });
  await p.locator('[data-testid^="item-"] .tl-text').first().tap();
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
