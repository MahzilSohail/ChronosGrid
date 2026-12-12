import { describe, expect, it } from 'vitest';
import { calculateRetryDelayMs, shouldRetry } from '../queues/retryPolicy.js';

describe('retryPolicy', () => {
  it('applies exponential backoff with jitter', () => {
    // randomFn = 0 -> exact base exponential
    expect(calculateRetryDelayMs(1, 1000, 60_000, () => 0)).toBe(1000);
    expect(calculateRetryDelayMs(2, 1000, 60_000, () => 0)).toBe(2000);
    expect(calculateRetryDelayMs(3, 1000, 60_000, () => 0)).toBe(4000);

    // randomFn = 1 -> +30% jitter
    expect(calculateRetryDelayMs(1, 1000, 60_000, () => 1)).toBe(1300);

    // Caps at maxDelayMs
    expect(calculateRetryDelayMs(10, 1000, 15_000, () => 0)).toBe(15_000);
  });

  it('determines retry eligibility based on maxRetries', () => {
    expect(shouldRetry(1, 3)).toBe(true);
    expect(shouldRetry(3, 3)).toBe(true);
    expect(shouldRetry(4, 3)).toBe(false);
    expect(shouldRetry(1, 0)).toBe(false);
  });
});
