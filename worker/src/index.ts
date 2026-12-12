import express from 'express';
import { initOtel, shutdownOtel, getTracer, extractTraceContext, context, SpanStatusCode } from './config/otel.js';
import { env } from './config/env.js';
import { query } from './config/db.js';
import { redis, redisSub } from './config/redis.js';
import { FairConsumer, QueuedJobMessage } from './queues/fairConsumer.js';
import { calculateRetryDelayMs, shouldRetry } from './queues/retryPolicy.js';
import { IdempotencyGuard } from './jobs/idempotency.js';
import { executeJobWorkload } from './jobs/executor.js';
import { LogStreamer } from './services/logStreamer.js';
import {
  register,
  workerActiveSlots,
  workerJobDuration,
  workerJobsCompleted,
  workerJobsDlq,
  workerJobsFailed,
  workerJobsRetried,
} from './services/metricsService.js';

initOtel();

const consumer = new FairConsumer(redis);
const idempotency = new IdempotencyGuard(redis);
const logStreamer = new LogStreamer();

const activeControllers = new Map<string, AbortController>();
let activeCount = 0;
let shuttingDown = false;

async function processMessage(msg: QueuedJobMessage): Promise<void> {
  const claimed = await idempotency.tryClaimExecution(msg.executionId, env.WORKER_ID, msg.timeoutMs);
  if (!claimed) {
    await consumer.releaseConcurrency(msg.tenantId, msg.jobId);
    return;
  }

  // Check if cancelled while sitting in queue
  const preCancelled = await redis.get(`exec:cancelled:${msg.executionId}`);
  if (preCancelled === '1') {
    await query(
      `UPDATE job_executions SET status = 'cancelled', finished_at = NOW() WHERE execution_id = $1`,
      [msg.executionId],
    );
    await idempotency.markDone(msg.executionId);
    await consumer.releaseConcurrency(msg.tenantId, msg.jobId);
    return;
  }

  const tracer = getTracer('worker');
  const parentCtx = extractTraceContext(msg.traceContext);

  await context.with(parentCtx, async () => {
    await tracer.startActiveSpan(`worker.execute:${msg.name}`, async (span) => {
      span.setAttributes({
        'job.id': msg.jobId,
        'job.execution_id': msg.executionId,
        'job.tenant_id': msg.tenantId,
        'job.attempt': msg.attempt,
        'worker.id': env.WORKER_ID,
      });

      const controller = new AbortController();
      activeControllers.set(msg.executionId, controller);

      let timedOut = false;
      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        controller.abort(`Execution timed out after ${msg.timeoutMs}ms`);
      }, msg.timeoutMs);

      const startedAt = Date.now();

      try {
        await query(
          `UPDATE job_executions
           SET status = 'running', attempt = $1, worker_id = $2, started_at = NOW()
           WHERE execution_id = $3`,
          [msg.attempt, env.WORKER_ID, msg.executionId],
        );

        const result = await executeJobWorkload({
          executionId: msg.executionId,
          jobId: msg.jobId,
          tenantId: msg.tenantId,
          name: msg.name,
          payload: msg.payload,
          signal: controller.signal,
          logStreamer,
        });

        const durationMs = Date.now() - startedAt;
        await query(
          `UPDATE job_executions
           SET status = 'completed', finished_at = NOW(), duration_ms = $1, result = $2, error = NULL
           WHERE execution_id = $3`,
          [durationMs, JSON.stringify(result), msg.executionId],
        );

        await idempotency.markDone(msg.executionId);
        workerJobsCompleted.inc({
          tenant_id: msg.tenantId,
          type: msg.type,
          worker_id: env.WORKER_ID,
        });
        workerJobDuration.observe({ tenant_id: msg.tenantId, type: msg.type }, durationMs / 1000);
        span.setStatus({ code: SpanStatusCode.OK });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const errorMessage = err instanceof Error ? err.message : String(err);
        const wasCancelled = (await redis.get(`exec:cancelled:${msg.executionId}`)) === '1';

        await logStreamer.log(msg.executionId, msg.jobId, msg.tenantId, 'error', errorMessage);

        if (wasCancelled) {
          await query(
            `UPDATE job_executions
             SET status = 'cancelled', finished_at = NOW(), duration_ms = $1, error = $2
             WHERE execution_id = $3`,
            [durationMs, 'Cancelled by user', msg.executionId],
          );
          await idempotency.markDone(msg.executionId);
        } else if (shouldRetry(msg.attempt, msg.maxRetries)) {
          const delayMs = calculateRetryDelayMs(msg.attempt);
          const nextAttempt = msg.attempt + 1;
          await logStreamer.log(
            msg.executionId,
            msg.jobId,
            msg.tenantId,
            'warn',
            `Scheduling retry attempt ${nextAttempt}/${msg.maxRetries + 1} in ${delayMs}ms`,
          );

          await query(
            `UPDATE job_executions
             SET status = 'queued', attempt = $1, duration_ms = $2, error = $3
             WHERE execution_id = $4`,
            [nextAttempt, durationMs, errorMessage, msg.executionId],
          );

          await idempotency.releaseClaim(msg.executionId);
          await consumer.scheduleRetry({ ...msg, attempt: nextAttempt }, delayMs);
          workerJobsRetried.inc({ tenant_id: msg.tenantId, worker_id: env.WORKER_ID });
        } else {
          // Max retries exhausted -> Dead-Letter Queue
          const finalStatus = timedOut ? 'timed_out' : 'dead_letter';
          await query(
            `UPDATE job_executions
             SET status = $1, finished_at = NOW(), duration_ms = $2, error = $3
             WHERE execution_id = $4`,
            [finalStatus === 'timed_out' ? 'dead_letter' : 'dead_letter', durationMs, errorMessage, msg.executionId],
          );

          await consumer.pushToDlq(msg, errorMessage);
          await idempotency.markDone(msg.executionId);

          workerJobsFailed.inc({
            tenant_id: msg.tenantId,
            type: msg.type,
            worker_id: env.WORKER_ID,
          });
          workerJobsDlq.inc({ tenant_id: msg.tenantId, worker_id: env.WORKER_ID });
        }

        span.recordException(err as Error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: errorMessage });
      } finally {
        clearTimeout(timeoutHandle);
        activeControllers.delete(msg.executionId);
        await consumer.releaseConcurrency(msg.tenantId, msg.jobId);
        await logStreamer.flush().catch(() => {});
        span.end();
      }
    });
  });
}

async function pollLoop(): Promise<void> {
  while (!shuttingDown) {
    try {
      await consumer.promoteDueRetries();

      while (!shuttingDown && activeCount < env.WORKER_CONCURRENCY) {
        const msg = await consumer.dequeue();
        if (!msg) break;

        activeCount++;
        workerActiveSlots.set({ worker_id: env.WORKER_ID }, activeCount);

        processMessage(msg)
          .catch((err) => console.error(`[worker:${env.WORKER_ID}] Unhandled task error:`, err))
          .finally(() => {
            activeCount--;
            workerActiveSlots.set({ worker_id: env.WORKER_ID }, activeCount);
          });
      }
    } catch (err) {
      console.error(`[worker:${env.WORKER_ID}] Poll loop error:`, err);
    }

    await new Promise((r) => setTimeout(r, 200));
  }
}

async function main(): Promise<void> {
  // Listen for live cancellation signals
  await redisSub.subscribe('jobs:cancel');
  redisSub.on('message', (channel, executionId) => {
    if (channel === 'jobs:cancel') {
      const controller = activeControllers.get(executionId);
      if (controller) {
        controller.abort('Cancelled by user');
      }
    }
  });

  // Periodic worker heartbeat for Admin cluster health panel
  const heartbeatInterval = setInterval(() => {
    redis
      .set(
        `worker:heartbeat:${env.WORKER_ID}`,
        JSON.stringify({
          workerId: env.WORKER_ID,
          activeJobs: activeCount,
          concurrency: env.WORKER_CONCURRENCY,
          lastSeenAt: new Date().toISOString(),
        }),
        'EX',
        15,
      )
      .catch(() => {});
  }, 5000);

  // Prometheus /metrics & /health endpoint
  const app = express();
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      workerId: env.WORKER_ID,
      activeJobs: activeCount,
      concurrency: env.WORKER_CONCURRENCY,
    });
  });
  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  const server = app.listen(env.WORKER_METRICS_PORT, () => {
    console.log(
      `[worker:${env.WORKER_ID}] Started (concurrency=${env.WORKER_CONCURRENCY}, metrics=:${env.WORKER_METRICS_PORT})`,
    );
  });

  pollLoop().catch((err) => {
    console.error('[worker] Poll loop crashed:', err);
    process.exit(1);
  });

  const shutdown = async () => {
    shuttingDown = true;
    clearInterval(heartbeatInterval);
    // Wait briefly for in-flight jobs to finish
    const deadline = Date.now() + 5000;
    while (activeCount > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await logStreamer.stop();
    server.close();
    await shutdownOtel();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[worker] Fatal startup error:', err);
  process.exit(1);
});
