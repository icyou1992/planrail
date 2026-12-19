export type PlanErrorCode =
  | "invalid_date"
  | "invalid_calendar"
  | "invalid_option"
  | "unknown_unit"
  | "conflicting_exceptions"
  | "split_mismatch"
  | "empty_outline"
  | "duplicate_unit";

/** 잘못된 입력은 조용히 보정하지 않고 코드가 붙은 오류로 낸다. */
export class PlanError extends Error {
  readonly code: PlanErrorCode;
  constructor(code: PlanErrorCode, message: string) {
    super(message);
    this.name = "PlanError";
    this.code = code;
  }
}
