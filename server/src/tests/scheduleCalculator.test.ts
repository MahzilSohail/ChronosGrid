import { describe, expect, it } from 'vitest';
import {
  computeNextRunAt,
  parseIntervalMs,
  validateJobSchedule,
} from '../jobs/scheduleCalculator.js';

describe('scheduleCalculator', () => {
  it('parses human-friendly intervals and raw milliseconds', () => {
    expect(parseIntervalMs('30s')).toBe(30_000);
    expect(parseIntervalMs('5m')).toBe(300_000);
    expect(parseIntervalMs('2h')).toBe(7_200_000);
    expect(parseIntervalMs('1d')).toBe(86_400_000);
    expect(parseIntervalMs('2500')).toBe(2500);
  });

  it('rejects intervals under 1000ms or invalid formats', () => {
    expect(() => parseIntervalMs('500ms')).toThrow();
    expect(() => parseIntervalMs('abc')).toThrow();
  });

  it('validates cron expressions and timezones', () => {
    expect(() => validateJobSchedule('cron', '0 2 * * *', 'America/New_York')).not.toThrow();
    expect(() => validateJobSchedule('cron', 'invalid cron', 'UTC')).toThrow();
    expect(() => validateJobSchedule('cron', '0 2 * * *', 'Invalid/Zone')).toThrow();
  });

  it('computes next_run_at for cron, interval, and one_off', () => {
    const ref = new Date('2026-01-01T00:00:00.000Z');

    const cronNext = computeNextRunAt('cron', '0 2 * * *', 'UTC', ref, true);
    expect(cronNext?.toISOString()).toBe('2026-01-01T02:00:00.000Z');

    const intervalNext = computeNextRunAt('interval', '5m', 'UTC', ref, false);
    expect(intervalNext?.toISOString()).toBe('2026-01-01T00:05:00.000Z');

    const oneOffInitial = computeNextRunAt('one_off', '2026-06-01T12:00:00.000Z', 'UTC', ref, true);
    expect(oneOffInitial?.toISOString()).toBe('2026-06-01T12:00:00.000Z');

    const oneOffAfter = computeNextRunAt('one_off', '2026-06-01T12:00:00.000Z', 'UTC', ref, false);
    expect(oneOffAfter).toBeNull();
  });
});
