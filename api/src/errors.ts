/** Errors that are safe to show to the user. `code` is also the only thing that reaches the logs. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

/** The input is valid to receive but cannot be assessed. Becomes a "Cannot assess" report, not a failure. */
export class CannotAssess extends Error {}
