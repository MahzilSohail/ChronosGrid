import { redis } from '../config/redis.js';
import { query } from '../config/db.js';

export interface LogEntry {
  executionId: string;
  jobId: string;
  tenantId: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  timestamp: string;
}

/**
 * Streams logs to Redis Pub/Sub in real time for live SSE dashboard viewing,
 * while batching PostgreSQL inserts to avoid overwhelming the database.
 */
export class LogStreamer {
  private buffer: LogEntry[] = [];
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(private readonly flushIntervalMs = 500) {
    this.flushTimer = setInterval(() => {
      this.flush().catch((err) => console.error('[logStreamer] Flush error:', err));
    }, this.flushIntervalMs);
  }

  async log(
    executionId: string,
    jobId: string,
    tenantId: string,
    level: 'info' | 'warn' | 'error',
    message: string,
  ): Promise<void> {
    const entry: LogEntry = {
      executionId,
      jobId,
      tenantId,
      level,
      message,
      timestamp: new Date().toISOString(),
    };

    // Real-time stream over Redis Pub/Sub
    await redis.publish(`logs:exec:${executionId}`, JSON.stringify(entry)).catch(() => {});

    this.buffer.push(entry);
    if (this.buffer.length >= 50) {
      await this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;
    const batch = this.buffer.splice(0, this.buffer.length);

    const values: unknown[] = [];
    const placeholders: string[] = [];

    batch.forEach((entry, idx) => {
      const base = idx * 6;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`,
      );
      values.push(
        entry.executionId,
        entry.jobId,
        entry.tenantId,
        entry.level,
        entry.message,
        entry.timestamp,
      );
    });

    await query(
      `INSERT INTO execution_logs (execution_id, job_id, tenant_id, level, message, timestamp)
       VALUES ${placeholders.join(', ')}`,
      values,
    );
  }

  async stop(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();
  }
}
