/**
 * Computes exponential backoff with jitter to prevent thundering-herd retries.
 * Formula: min(maxDelayMs, baseDelayMs * 2^(attempt - 1)) + random_jitter(0..30%)
 */
export function calculateRetryDelayMs(
  attempt: number,
  baseDelayMs = 1000,
  maxDelayMs = 60_000,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, attempt);
  const exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, safeAttempt - 1));
  const jitter = Math.floor(exponential * 0.3 * randomFn());
  return exponential + jitter;
}

export function shouldRetry(attempt: number, maxRetries: number): boolean {
  return attempt <= maxRetries;
}
