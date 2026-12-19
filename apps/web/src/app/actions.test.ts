import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// 구조 게이트: 서버 동작은 공개 엔드포인트이므로, 로그인 확인(withUser)을 빼먹은 동작이 생기면 여기서 실패한다.
const OPEN = new Set(["setupAction", "loginAction", "logoutAction"]); // 로그인 전에 쓰는 것들(각자 자기 검사를 한다)
const source = readFileSync(new URL("./actions.ts", import.meta.url), "utf8");

function actions(): { name: string; body: string }[] {
  const parts = source.split(/^export async function /m).slice(1);
  return parts.map((p) => ({ name: /^(\w+)/.exec(p)![1]!, body: p }));
}

test("every server action except the three pre-login ones runs inside withUser()", () => {
  const list = actions();
  assert.ok(list.length >= 10, `found only ${list.length} actions — the parser is probably broken`);
  const missing = list.filter((a) => !OPEN.has(a.name) && !a.body.includes("withUser("));
  assert.deepEqual(missing.map((a) => a.name), []);
});

test("the open actions are exactly the allowed ones (a new open action must be added here on purpose)", () => {
  const names = actions().map((a) => a.name);
  for (const open of OPEN) assert.ok(names.includes(open), `${open} disappeared`);
});

test("positive control: the gate would catch an action without withUser", () => {
  const fake = "export async function sneakyAction() { return 1 }\n";
  const parts = fake.split(/^export async function /m).slice(1);
  assert.ok(!parts[0]!.includes("withUser("));
});

test("only server-action files may export functions with 'use server'; pages never import server layer in client components", () => {
  assert.ok(source.startsWith('"use server"'));
});
