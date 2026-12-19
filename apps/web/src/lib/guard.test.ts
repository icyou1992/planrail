import assert from "node:assert/strict";
import { test } from "node:test";
import { guard } from "./guard";

const g = (pathname: string, method = "GET", host: string | null = "localhost:3100", hasActionHeader = false, env = {}) =>
  guard({ pathname, method, host, hasActionHeader }, env);

test("share paths are read-only: no writes and no server actions, from any host", () => {
  assert.equal(g("/s/abc", "GET", "plans.example.com"), null);
  assert.equal(g("/s/abc", "HEAD", "plans.example.com"), null);
  for (const m of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) assert.equal(g("/s/abc", m), 405, m);
  assert.equal(g("/s/abc", "GET", "localhost", true), 405, "action header on a GET");
  assert.equal(g("/s", "POST"), 405);
});

test("everything else needs a known host name", () => {
  for (const host of ["localhost:3100", "127.0.0.1", "[::1]:3100", "LOCALHOST"]) assert.equal(g("/", "GET", host), null, host);
  assert.equal(g("/", "GET", "evil.example:3100"), 421);
  assert.equal(g("/", "POST", "evil.example"), 421);
  assert.equal(g("/", "GET", null), 421);
  assert.equal(g("/", "GET", "localhost.evil.example"), 421);
  const env = { publicUrl: "https://plans.example.com", allowedHosts: "10.0.0.5:3100, nas" };
  for (const host of ["plans.example.com", "10.0.0.5:3100", "nas"]) assert.equal(g("/timeline", "GET", host, false, env), null, host);
  assert.equal(g("/", "GET", "x", false, { publicUrl: "not a url" }), 421);
});

test("a path that only starts with the letter s is not treated as a share path", () => {
  assert.equal(g("/settings", "GET", "evil.example"), 421);
});

test("a bare IPv6 address in the allowed list matches its bracketed Host header", () => {
  const env = { allowedHosts: "2001:db8::1, [fd00::2]:3100" };
  assert.equal(g("/", "GET", "[2001:db8::1]:3100", false, env), null);
  assert.equal(g("/", "GET", "[fd00::2]", false, env), null);
  assert.equal(g("/", "GET", "[2001:db8::2]", false, env), 421);
});
