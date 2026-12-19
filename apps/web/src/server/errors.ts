export type AppErrorCode =
  | "invalid_input"
  | "not_found"
  | "empty_outline"
  | "conflict";

/** 화면에 돌려줘도 안전한 코드만 담는다. 내부 사정(경로·SQL)은 메시지에 넣지 않는다. */
export class AppError extends Error {
  readonly code: AppErrorCode;
  constructor(code: AppErrorCode, message: string = code) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}
