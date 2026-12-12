import { v4 as uuidv4 } from 'uuid';
import { withTransaction } from '../config/db.js';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { getTracer, injectTraceContext, SpanStatusCode } from '../config/otel.js';
import { LeaderElection } from './leaderElection.js';
import { computeNextRunAt, JobType } from './scheduleCalculator.js';
import { FairQueue, QueuedJobMessage } from '../queues/fairQueue.js';
import { jobsScheduledCounter, schedulerPollDuration } from '../services/metricsService.js';

interface DueJobRow {
  id: string;
  tenant_id: string;
  name: string;
  type: JobType;
  schedule: string;
  timezone: string;
  payload: Record<string, unknown>;
  timeout_ms: number;
  max_retries: number;
  concurrency_limit: number;
  next_run_at: Date;
  tenant_max_concurrency: number;
  db_now: Date;
}

/**
 * Distributed Scheduler node.
 * Coordinates via Redis leader election and PostgreSQL row-level locking
 * (`FOR UPDATE SKIP LOCKED`) to guarantee exactly-once scheduling.
 */
export class DistributedScheduler {
  private readonly leaderElection: LeaderElection;
  private readonly fairQueue: FairQueue;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly nodeId: string = env.SCHEDULER_NODE_ID,
    private readonly pollIntervalMs: number = env.SCHEDULER_POLL_INTERVAL_MS,
    private readonly batchSize: number = env.SCHEDULER_BATCH_SIZE,
  ) {
    this.leaderElection = new LeaderElection(redis, this.nodeId, env.LEADER_LOCK_TTL_MS);
    this.fairQueue = new FairQueue(redis);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    console.log(`[scheduler:${this.nodeId}] Started (poll=${this.pollIntervalMs}ms)`);
    this.scheduleNextTick(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.leaderElection.release();
    console.log(`[scheduler:${this.nodeId}] Stopped and released leader lock`);
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      try {
        await this.tick();
      } catch (err) {
        console.error(`[scheduler:${this.nodeId}] Tick error:`, err);
      } finally {
        this.scheduleNextTick(this.pollIntervalMs);
      }
    }, delayMs);
  }

  async tick(): Promise<number> {
    const isLeader = await this.leaderElection.tryAcquireOrRenew();
    if (!isLeader) {
      return 0;
    }

    const endTimer = schedulerPollDuration.startTimer();
    const tracer = getTracer('scheduler');

    return tracer.startActiveSpan('scheduler.pollAndEnqueue', async (span) => {
      try {
        const messagesToEnqueue = await withTransaction(async (client) => {
          const dueRes = await client.query<DueJobRow>(
            `SELECT j.id, j.tenant_id, j.name, j.type, j.schedule, j.timezone, j.payload,
                    j.timeout_ms, j.max_retries, j.concurrency_limit, j.next_run_at,
                    t.max_concurrency AS tenant_max_concurrency,
                    NOW() AS db_now
             FROM jobs j
             JOIN tenants t ON t.id = j.tenant_id
             WHERE j.status = 'active'
               AND t.status = 'active'
               AND j.next_run_at IS NOT NULL
               AND j.next_run_at <= NOW()
             ORDER BY j.next_run_at ASC
             LIMIT $1
             FOR UPDATE OF j SKIP LOCKED`,
            [this.batchSize],
          );

          if (dueRes.rows.length === 0) {
            return [];
          }

          const queued: QueuedJobMessage[] = [];
          const traceContext = injectTraceContext();
          const traceId = span.spanContext().traceId;

          for (const job of dueRes.rows) {
            const dbNow = new Date(job.db_now);
            const executionId = `${job.id}:${dbNow.getTime()}:${uuidv4().slice(0, 8)}`;

            await client.query(
              `INSERT INTO job_executions (
                 execution_id, job_id, tenant_id, status, attempt, max_retries, scheduled_at, trace_id
               ) VALUES ($1, $2, $3, 'queued', 1, $4, $5, $6)
               ON CONFLICT (execution_id) DO NOTHING`,
              [executionId, job.id, job.tenant_id, job.max_retries, dbNow, traceId],
            );

            const nextRunAt = computeNextRunAt(
              job.type,
              job.schedule,
              job.timezone,
              dbNow,
              false,
            );

            if (nextRunAt === null) {
              await client.query(
                `UPDATE jobs
                 SET status = 'completed', last_run_at = $1, next_run_at = NULL, updated_at = NOW()
                 WHERE id = $2`,
                [dbNow, job.id],
              );
            } else {
              await client.query(
                `UPDATE jobs
                 SET last_run_at = $1, next_run_at = $2, updated_at = NOW()
                 WHERE id = $3`,
                [dbNow, nextRunAt, job.id],
              );
            }

            queued.push({
              executionId,
              jobId: job.id,
              tenantId: job.tenant_id,
              name: job.name,
              type: job.type,
              payload: job.payload || {},
              timeoutMs: job.timeout_ms,
              maxRetries: job.max_retries,
              attempt: 1,
              concurrencyLimit: job.concurrency_limit,
              tenantMaxConcurrency: job.tenant_max_concurrency,
              scheduledAt: dbNow.toISOString(),
              traceContext,
            });
          }

          return queued;
        });

        if (messagesToEnqueue.length > 0) {
          await this.fairQueue.enqueueBatch(messagesToEnqueue);
          for (const msg of messagesToEnqueue) {
            jobsScheduledCounter.inc({ tenant_id: msg.tenantId, type: msg.type });
          }
          await this.fairQueue.getQueueDepth();
        }

        span.setAttribute('scheduler.enqueued_count', messagesToEnqueue.length);
        span.setStatus({ code: SpanStatusCode.OK });
        return messagesToEnqueue.length;
      } catch (err) {
        span.recordException(err as Error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
        throw err;
      } finally {
        endTimer();
        span.end();
      }
    });
  }

  async getCurrentLeader(): Promise<string | null> {
    return this.leaderElection.getCurrentLeader();
  }
}
