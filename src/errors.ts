export type ErrorCode =
  | 'CONFIG'
  | 'AUTH'
  | 'PERMISSION'
  | 'RATE_LIMIT'
  | 'NETWORK'
  | 'REDIRECT'
  | 'SCHEMA'
  | 'ROW_LIMIT'
  | 'UNAVAILABLE'
  | 'LEASE_LOST'
  | 'CONFLICT'
  | 'NOT_FOUND';
/** Messages are controlled by us. Never persist untrusted upstream bodies or secrets. */
export class RiscontroError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly retryable = false,
    /** Provider wait in whole seconds, possibly unbounded; set only for a rate limit that stated one. */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'RiscontroError';
  }
}
// Preserve constructor identity for clients handling errors from older code.
export { RiscontroError as PulseError };
export function safeError(error: unknown): { code: ErrorCode; message: string } {
  return error instanceof RiscontroError
    ? { code: error.code, message: error.message.slice(0, 400) }
    : {
        code: 'UNAVAILABLE',
        message:
          'Operation failed. Check the private operator environment; no upstream payload was stored.',
      };
}
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RiscontroError('SCHEMA', message);
}
