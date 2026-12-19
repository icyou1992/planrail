import { compileCalendar, type WorkCalendar } from "./calendar.ts";
import { toDayNumber } from "./date.ts";
import { PlanError } from "./errors.ts";

export type WorkflowStep = {
  key: string;
  label: string;
  /** 한 회차에 주는 근무일 수. */
  defaultDays: number;
  /** once: 한 번 하면 끝. until_done: «한 번 더»를 사람이 고를 수 있다. */
  repeat: "once" | "until_done";
  /** until_done 의 회차 상한. 없으면 무제한. */
  maxRounds?: number;
  /** true 면 «남은 개수»를 적고, 0 이 되면 자동 통과한다. */
  trackRemaining?: boolean;
};

export type StepProgress = {
  round: number;
  remaining: number | null;
  status: "active" | "passed";
  dueDate: string;
};

export type CompleteInput = {
  today: string;
  remaining?: number | null;
  /** 반복 단계에서 회차를 마칠 때 사람이 고른다. 남은 개수가 0 이면 필요 없다. */
  decision?: "again" | "pass";
};

export type StepResult =
  | { ok: true; outcome: "passed" | "next_round"; progress: StepProgress }
  | { ok: false; reason: "already_passed" | "needs_decision" | "max_rounds_reached" | "invalid_remaining" };

/** 설정 오류는 흐름의 결과가 아니라 호출 쪽 버그이므로 오류로 던진다. */
function assertStep(step: WorkflowStep): void {
  if (!Number.isInteger(step.defaultDays) || step.defaultDays < 0) throw new PlanError("invalid_option", `defaultDays must be an integer >= 0: ${step.key}`);
  if (step.maxRounds !== undefined && (!Number.isInteger(step.maxRounds) || step.maxRounds < 1)) throw new PlanError("invalid_option", `maxRounds must be an integer >= 1: ${step.key}`);
}

export function startStep(step: WorkflowStep, today: string, calendar: WorkCalendar): StepProgress {
  assertStep(step);
  const cal = compileCalendar(calendar);
  return { round: 1, remaining: null, status: "active", dueDate: cal.addWorkdays(today, step.defaultDays) };
}

/** 현재 회차를 마친다. 입력이 규칙에 어긋나면 상태를 바꾸지 않고 이유를 돌려준다. */
export function completeRound(step: WorkflowStep, progress: StepProgress, input: CompleteInput, calendar: WorkCalendar): StepResult {
  assertStep(step);
  toDayNumber(input.today); // 어떤 경로로 끝나든 날짜와 달력이 틀렸으면 먼저 알린다
  compileCalendar(calendar);
  if (progress.status === "passed") return { ok: false, reason: "already_passed" };

  let remaining = progress.remaining;
  if (input.remaining === null) {
    remaining = null; // 호출자가 «값 없음»으로 지웠다
  } else if (input.remaining !== undefined) {
    if (!Number.isInteger(input.remaining) || input.remaining < 0) return { ok: false, reason: "invalid_remaining" };
    remaining = step.trackRemaining ? input.remaining : null;
  }

  const passed = (): StepResult => ({ ok: true, outcome: "passed", progress: { ...progress, remaining, status: "passed" } });

  if (step.repeat === "once") return passed();
  if (step.trackRemaining && remaining === 0) return passed();
  if (input.decision === undefined) return { ok: false, reason: "needs_decision" };
  if (input.decision === "pass") return passed();

  if (step.maxRounds !== undefined && progress.round >= step.maxRounds) return { ok: false, reason: "max_rounds_reached" };
  const cal = compileCalendar(calendar);
  return {
    ok: true,
    outcome: "next_round",
    progress: { round: progress.round + 1, remaining, status: "active", dueDate: cal.addWorkdays(input.today, step.defaultDays) },
  };
}
