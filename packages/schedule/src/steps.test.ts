import assert from "node:assert/strict";
import { test } from "node:test";
import { MON_FRI, completeRound, startStep, type StepProgress, type WorkflowStep } from "./index.ts";

const calendar = { workDays: MON_FRI };
const wrongAnswers: WorkflowStep = { key: "wrong", label: "Wrong answers", defaultDays: 3, repeat: "until_done", trackRemaining: true };

function mustOk(r: ReturnType<typeof completeRound>) {
  assert.ok(r.ok, `expected ok, got ${JSON.stringify(r)}`);
  return r;
}

test("«한 번 더» three times walks round 1 → 4", () => {
  let p: StepProgress = startStep(wrongAnswers, "2026-12-18", calendar);
  assert.deepEqual(p, { round: 1, remaining: null, status: "active", dueDate: "2026-12-23" });
  const rounds = [p.round];
  let today = "2026-12-23";
  for (const remaining of [8, 5, 2]) {
    const r = mustOk(completeRound(wrongAnswers, p, { today, remaining, decision: "again" }, calendar));
    assert.equal(r.outcome, "next_round");
    p = r.progress;
    rounds.push(p.round);
    assert.equal(p.remaining, remaining);
    assert.equal(p.status, "active");
    today = p.dueDate;
  }
  assert.deepEqual(rounds, [1, 2, 3, 4]);
  assert.equal(startStep(wrongAnswers, "2026-12-18", calendar).dueDate, "2026-12-23");
  // round 2 due = today(12-23) + 3 working days
  const r2 = mustOk(completeRound(wrongAnswers, startStep(wrongAnswers, "2026-12-18", calendar), { today: "2026-12-23", remaining: 4, decision: "again" }, calendar));
  assert.equal(r2.progress.dueDate, "2026-12-28");
});

test("remaining 0 passes automatically, no decision needed", () => {
  const p = startStep(wrongAnswers, "2026-12-18", calendar);
  const r = mustOk(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: 0 }, calendar));
  assert.equal(r.outcome, "passed");
  assert.equal(r.progress.status, "passed");
  assert.equal(r.progress.remaining, 0);
});

test("remaining 0 beats «again»: a finished step cannot be repeated", () => {
  const p = startStep(wrongAnswers, "2026-12-18", calendar);
  const r = mustOk(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: 0, decision: "again" }, calendar));
  assert.equal(r.outcome, "passed");
});

test("repeat step with items left needs an explicit decision", () => {
  const p = startStep(wrongAnswers, "2026-12-18", calendar);
  assert.deepEqual(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: 3 }, calendar), { ok: false, reason: "needs_decision" });
  const passed = mustOk(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: 3, decision: "pass" }, calendar));
  assert.equal(passed.outcome, "passed");
});

test("maxRounds = 2: a third round is impossible, passing is still allowed", () => {
  const limited: WorkflowStep = { ...wrongAnswers, maxRounds: 2 };
  let p = startStep(limited, "2026-12-18", calendar);
  p = mustOk(completeRound(limited, p, { today: "2026-12-23", remaining: 5, decision: "again" }, calendar)).progress;
  assert.equal(p.round, 2);
  assert.deepEqual(completeRound(limited, p, { today: "2026-12-28", remaining: 3, decision: "again" }, calendar), { ok: false, reason: "max_rounds_reached" });
  assert.equal(mustOk(completeRound(limited, p, { today: "2026-12-28", remaining: 3, decision: "pass" }, calendar)).outcome, "passed");
});

test("once-steps finish in one go; passed steps stay passed", () => {
  const once: WorkflowStep = { key: "read", label: "Read", defaultDays: 2, repeat: "once" };
  const p = startStep(once, "2026-12-18", calendar);
  const done = mustOk(completeRound(once, p, { today: "2026-12-21" }, calendar));
  assert.equal(done.progress.status, "passed");
  assert.deepEqual(completeRound(once, done.progress, { today: "2026-12-22" }, calendar), { ok: false, reason: "already_passed" });
});

test("bad remaining counts are refused, and untracked steps ignore the count", () => {
  const p = startStep(wrongAnswers, "2026-12-18", calendar);
  assert.deepEqual(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: -1, decision: "again" }, calendar), { ok: false, reason: "invalid_remaining" });
  assert.deepEqual(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: 1.5, decision: "again" }, calendar), { ok: false, reason: "invalid_remaining" });
  const untracked: WorkflowStep = { ...wrongAnswers, trackRemaining: false };
  const q = startStep(untracked, "2026-12-18", calendar);
  const r = mustOk(completeRound(untracked, q, { today: "2026-12-23", remaining: 0, decision: "again" }, calendar));
  assert.equal(r.outcome, "next_round");
  assert.equal(r.progress.remaining, null);
});

// ---- 교차 리뷰(2026-12-18) 반영 시험 ----

test("the round limit is a ceiling: a progress already past it cannot go again", () => {
  const limited: WorkflowStep = { ...wrongAnswers, maxRounds: 1 };
  const late: StepProgress = { round: 2, remaining: 3, status: "active", dueDate: "2026-12-28" };
  assert.deepEqual(completeRound(limited, late, { today: "2026-12-28", remaining: 2, decision: "again" }, calendar), { ok: false, reason: "max_rounds_reached" });
});

test("nonsense step settings throw instead of producing a quietly wrong plan", () => {
  assert.throws(() => startStep({ ...wrongAnswers, maxRounds: 0 }, "2026-12-18", calendar));
  assert.throws(() => startStep({ ...wrongAnswers, defaultDays: -3 }, "2026-12-18", calendar));
  assert.throws(() => startStep({ ...wrongAnswers, defaultDays: 1.5 }, "2026-12-18", calendar));
});

test("an explicit null clears the remaining count; a bad date or calendar is caught even when passing", () => {
  const p: StepProgress = { round: 1, remaining: 5, status: "active", dueDate: "2026-12-23" };
  const cleared = mustOk(completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: null, decision: "again" }, calendar));
  assert.equal(cleared.progress.remaining, null);
  assert.throws(() => completeRound(wrongAnswers, p, { today: "not-a-date", remaining: 0 }, calendar));
  assert.throws(() => completeRound(wrongAnswers, p, { today: "2026-12-23", remaining: 0 }, { workDays: [] }));
});
