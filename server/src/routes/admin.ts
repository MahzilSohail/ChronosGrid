import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { checkDbHealth, query } from '../config/db.js';
import { checkRedisHealth, redis } from '../config/redis.js';
import { FairQueue } from '../queues/fairQueue.js';
import { injectTraceContext } from '../config/otel.js';

const router = Router();
const fairQueue = new FairQueue(redis);

router.use(authenticate, requireAdmin);

// List all tenants with quota & usage stats
router.get('/tenants', async (_req, res, next) => {
  try {
    const result = await query<{
      id: string;
      name: string;
      slug: string;
      status: string;
      max_concurrency: number;
      rate_limit_per_min: number;
      created_at: string;
      job_count: string;
      execution_count: string;
      failed_count: string;
    }>(
      `SELECT t.*,
              (SELECT COUNT(*) FROM jobs j WHERE j.tenant_id = t.id)::text AS job_count,
              (SELECT COUNT(*) FROM job_executions e WHERE e.tenant_id = t.id)::text AS execution_count,
              (SELECT COUNT(*) FROM job_executions e WHERE e.tenant_id = t.id AND e.status IN ('failed', 'timed_out', 'dead_letter'))::text AS failed_count
       FROM tenants t
       ORDER BY t.created_at DESC`,
    );

    const tenants = await Promise.all(
      result.rows.map(async (t) => {
        const activeConcurrency = Number((await redis.get(`concurrency:tenant:${t.id}`)) || 0);
        return {
          ...t,
          job_count: Number(t.job_count),
          execution_count: Number(t.execution_count),
          failed_count: Number(t.failed_count),
          active_concurrency: activeConcurrency,
        };
      }),
    );

    res.json({ tenants });
  } catch (err) {
    next(err);
  }
});

const updateTenantSchema = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  maxConcurrency: z.number().int().min(1).max(500).optional(),
  rateLimitPerMin: z.number().int().min(1).max(10000).optional(),
});

// Suspend/reactivate tenant or update quotas
router.patch('/tenants/:id', async (req, res, next) => {
  try {
    const body = updateTenantSchema.parse(req.body);
    const result = await query(
      `UPDATE tenants
       SET status = COALESCE($1, status),
           max_concurrency = COALESCE($2, max_concurrency),
           rate_limit_per_min = COALESCE($3, rate_limit_per_min),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [body.status ?? null, body.maxConcurrency ?? null, body.rateLimitPerMin ?? null, req.params.id],
    );
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Tenant not found' });
      return;
    }

    await query(
      `INSERT INTO audit_logs (tenant_id, actor_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'tenant.update', 'tenant', $3, $4)`,
      [req.params.id, req.auth!.userId, req.params.id, JSON.stringify(body)],
    );

    res.json({ tenant: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Inspect Dead-Letter Queue jobs
router.get('/dlq', async (_req, res, next) => {
  try {
    const result = await query(
      `SELECT e.*, j.name AS job_name, j.type AS job_type, t.name AS tenant_name
       FROM job_executions e
       JOIN jobs j ON j.id = e.job_id
       JOIN tenants t ON t.id = e.tenant_id
       WHERE e.status = 'dead_letter'
       ORDER BY e.finished_at DESC NULLS LAST, e.created_at DESC
       LIMIT 100`,
    );
    res.json({ deadLetterJobs: result.rows });
  } catch (err) {
    next(err);
  }
});

// Re-queue a dead-letter job execution
router.post('/dlq/:executionId/requeue', async (req, res, next) => {
  try {
    const execRes = await query<{
      job_id: string;
      tenant_id: string;
      name: string;
      type: 'cron' | 'interval' | 'one_off';
      payload: Record<string, unknown>;
      timeout_ms: number;
      max_retries: number;
      concurrency_limit: number;
      tenant_max_concurrency: number;
    }>(
      `SELECT e.job_id, e.tenant_id, j.name, j.type, j.payload, j.timeout_ms,
              j.max_retries, j.concurrency_limit, t.max_concurrency AS tenant_max_concurrency
       FROM job_executions e
       JOIN jobs j ON j.id = e.job_id
       JOIN tenants t ON t.id = e.tenant_id
       WHERE e.execution_id = $1 AND e.status = 'dead_letter'`,
      [req.params.executionId],
    );

    const row = execRes.rows[0];
    if (!row) {
      res.status(404).json({ error: 'Dead-letter execution not found' });
      return;
    }

    const now = new Date();
    const newExecutionId = `${row.job_id}:requeue:${uuidv4().slice(0, 12)}`;
    const inserted = await query(
      `INSERT INTO job_executions (
         execution_id, job_id, tenant_id, status, attempt, max_retries, scheduled_at
       ) VALUES ($1, $2, $3, 'queued', 1, $4, $5)
       RETURNING *`,
      [newExecutionId, row.job_id, row.tenant_id, row.max_retries, now],
    );

    await fairQueue.enqueue({
      executionId: newExecutionId,
      jobId: row.job_id,
      tenantId: row.tenant_id,
      name: row.name,
      type: row.type,
      payload: row.payload || {},
      timeoutMs: row.timeout_ms,
      maxRetries: row.max_retries,
      attempt: 1,
      concurrencyLimit: row.concurrency_limit,
      tenantMaxConcurrency: row.tenant_max_concurrency,
      scheduledAt: now.toISOString(),
      traceContext: injectTraceContext(),
    });

    await query(
      `INSERT INTO audit_logs (tenant_id, actor_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'dlq.requeue', 'execution', $3, $4)`,
      [
        row.tenant_id,
        req.auth!.userId,
        newExecutionId,
        JSON.stringify({ originalExecutionId: req.params.executionId }),
      ],
    );

    res.status(202).json({ execution: inserted.rows[0] });
  } catch (err) {
    next(err);
  }
});

// System-wide health & cluster status
router.get('/health', async (_req, res, next) => {
  try {
    const [dbOk, redisOk, leader, queueDepth, workerKeys] = await Promise.all([
      checkDbHealth(),
      checkRedisHealth(),
      redis.get('scheduler:leader'),
      fairQueue.getQueueDepth(),
      redis.keys('worker:heartbeat:*'),
    ]);

    const workers =
      workerKeys.length > 0
        ? (await redis.mget(...workerKeys))
            .filter((v): v is string => Boolean(v))
            .map((v) => JSON.parse(v))
        : [];

    res.json({
      status: dbOk && redisOk ? 'healthy' : 'degraded',
      dbOk,
      redisOk,
      schedulerLeader: leader,
      queueDepth,
      activeWorkers: workers,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
