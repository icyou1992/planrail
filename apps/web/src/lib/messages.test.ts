import assert from "node:assert/strict";
import { test } from "node:test";
import { en, ko, pickLocale, translate } from "./messages";

test("Korean has exactly the same keys as English, and no empty text", () => {
  assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort());
  for (const [k, v] of Object.entries(ko)) assert.ok(v.trim().length > 0, k);
});

test("placeholders match between languages", () => {
  const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
  for (const k of Object.keys(en) as (keyof typeof en)[]) assert.equal(vars(ko[k]), vars(en[k]), k);
});

test("translate fills placeholders; English is the default and only the chosen cookie changes it", () => {
  assert.equal(translate("en", "percentDone", { n: 40 }), "40% done");
  assert.equal(translate("ko", "percentDone", { n: 40 }), "40% 완료");
  assert.equal(pickLocale("ko"), "ko");
  assert.equal(pickLocale(undefined), "en");
  assert.equal(pickLocale("fr"), "en");
});
