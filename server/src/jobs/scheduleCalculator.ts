import cronParser from 'cron-parser';

export type JobType = 'cron' | 'interval' | 'one_off';

/**
 * Parses human-friendly interval strings ("30s", "5m", "2h", "1d") or raw milliseconds.
 * Minimum interval is 1000ms (1 second) to protect scheduler/queue stability.
 */
export function parseIntervalMs(schedule: string): number {
  const trimmed = schedule.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed);
    if (ms < 1000) throw new Error('Interval must be at least 1000ms');
    return ms;
  }

  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/.exec(trimmed);
  if (!match) {
    throw new Error('Invalid interval format. Use e.g. "30s", "5m", "2h", "1d", or milliseconds.');
  }

  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };

  const ms = Math.round(value * multipliers[unit]);
  if (ms < 1000) {
    throw new Error('Interval must be at least 1 second');
  }
  return ms;
}

export function validateTimezone(timezone: string): void {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    throw new Error(`Invalid IANA timezone: ${timezone}`);
  }
}

export function validateJobSchedule(type: JobType, schedule: string, timezone = 'UTC'): void {
  validateTimezone(timezone);

  if (type === 'cron') {
    try {
      cronParser.parseExpression(schedule, { tz: timezone });
    } catch (err) {
      throw new Error(`Invalid cron expression: ${(err as Error).message}`);
    }
    return;
  }

  if (type === 'interval') {
    parseIntervalMs(schedule);
    return;
  }

  if (type === 'one_off') {
    const ts = Date.parse(schedule);
    if (Number.isNaN(ts)) {
      throw new Error('Invalid one_off timestamp. Provide a valid ISO-8601 date string.');
    }
    return;
  }

  throw new Error(`Unsupported job type: ${type}`);
}

/**
 * Computes the next run timestamp for a job starting from `referenceTime`.
 * Returns `null` when a one-off job has already been scheduled.
 */
export function computeNextRunAt(
  type: JobType,
  schedule: string,
  timezone = 'UTC',
  referenceTime = new Date(),
  isInitial = false,
): Date | null {
  if (type === 'cron') {
    const interval = cronParser.parseExpression(schedule, {
      currentDate: referenceTime,
      tz: timezone,
    });
    return interval.next().toDate();
  }

  if (type === 'interval') {
    const ms = parseIntervalMs(schedule);
    return new Date(referenceTime.getTime() + ms);
  }

  if (type === 'one_off') {
    if (!isInitial) {
      return null; // One-off jobs do not reschedule after firing
    }
    return new Date(schedule);
  }

  return null;
}
