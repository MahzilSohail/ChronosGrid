import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { authenticate } from '../middleware/auth.js';
import { query } from '../config/db.js';
import { redis } from '../config/redis.js';
import { computeNextRunAt, JobType, validateJobSchedule } from '../jobs/scheduleCalculator.js';
import { FairQueue } from '../queues/fairQueue.js';
import { injectTraceContext } from '../config/otel.js';
import { jobsScheduledCounter } from '../services/metricsService.js';

const router = Router();
const fairQueue = new FairQueue(redis);

const createJobSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(['cron', 'interval', 'one_off']),
  schedule: z.string().min(1).max(200),
  timezone: z.string().min(1).max(64).default('UTC'),
  payload: z.record(z.unknown()).default({}),
  timeoutMs: z.number().int().min(100).max(3600000).default(30000),
  maxRetries: z.number().int().min(0).max(20).default(3),
  concurrencyLimit: z.number().int().min(1).max(100).default(5),
});

const updateJobSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  schedule: z.string().min(1).max(200).optional(),
  timezone: z.string().min(1).max(64).optional(),
  payload: z.record(z.unknown()).optional(),
  timeoutMs: z.number().int().min(100).max(3600000).optional(),
  maxRetries: z.number().int().min(0).max(20).optional(),
  concurrencyLimit: z.number().int().min(1).max(100).optional(),
  status: z.enum(['active', 'paused', 'disabled']).optional(),
});

router.use(authenticate);

// List jobs with tenant isolation & filters (status, job type, date range, search, admin tenant filter)
router.get('/', async (req, res, next) => {
  try {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (req.auth!.role !== 'Admin') {
      params.push(req.auth!.tenantId);
      conditions.push(`j.tenant_id = $${params.length}`);
    } else if (typeof req.query.tenantId === 'string' && req.query.tenantId) {
      params.push(req.query.tenantId);
      conditions.push(`j.tenant_id = $${params.length}`);
    }

    if (typeof req.query.status === 'string' && req.query.status) {
      params.push(req.query.status);
      conditions.push(`j.status = $${params.length}`);
    }

    if (typeof req.query.type === 'string' && req.query.type) {
      params.push(req.query.type);
      conditions.push(`j.type = $${params.length}`);
    }

    if (typeof req.query.from === 'string' && req.query.from) {
      params.push(req.query.from);
      conditions.push(`j.created_at >= $${params.length}::timestamptz`);
    }

    if (typeof req.query.to === 'string' && req.query.to) {
      params.push(req.query.to);
      conditions.push(`j.created_at <= $${params.length}::timestamptz`);
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      params.push(`%${req.query.search.trim()}%`);
      conditions.push(`j.name ILIKE $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    params.push(limit, offset);
    const sql = `
      SELECT j.*, t.name AS tenant_name
      FROM jobs j
      JOIN tenants t ON t.id = j.tenant_id
      ${whereClause}
      ORDER BY j.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const result = await query(sql, params);
    res.json({ jobs: result.rows });
  } catch (err) {
    next(err);
  }
});

// Create a new job
router.post('/', async (req, res, next) => {
  try {
    const body = createJobSchema.parse(req.body);
    try {
      validateJobSchedule(body.type, body.schedule, body.timezone);
    } catch (validationErr) {
      res.status(400).json({ error: (validationErr as Error).message });
      return;
    }

    const nextRunAt = computeNextRunAt(body.type, body.schedule, body.timezone, new Date(), true);

    const result = await query(
      `INSERT INTO jobs (
         tenant_id, created_by, name, type, schedule, timezone, payload,
         timeout_ms, max_retries, concurrency_limit, status, next_run_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11)
       RETURNING *`,
      [
        req.auth!.tenantId,
        req.auth!.userId,
        body.name,
        body.type,
        body.schedule,
        body.timezone,
        JSON.stringify(body.payload),
        body.timeoutMs,
        body.maxRetries,
        body.concurrencyLimit,
        nextRunAt,
      ],
    );

    const job = result.rows[0];
    await query(
      `INSERT INTO audit_logs (tenant_id, actor_id, action, resource_type, resource_id)
       VALUES ($1, $2, 'job.create', 'job', $3)`,
      [req.auth!.tenantId, req.auth!.userId, job.id],
    );

    res.status(201).json({ job });
  } catch (err) {
    next(err);
  }
});

// Get single job with recent execution history
router.get('/:id', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND j.tenant_id = $2';
    const params = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];

    const jobRes = await query(
      `SELECT j.*, t.name AS tenant_name
       FROM jobs j
       JOIN tenants t ON t.id = j.tenant_id
       WHERE j.id = $1 ${tenantFilter}`,
      params,
    );
    if (jobRes.rowCount === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const execRes = await query(
      `SELECT * FROM job_executions
       WHERE job_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.params.id],
    );

    res.json({ job: jobRes.rows[0], executions: execRes.rows });
  } catch (err) {
    next(err);
  }
});

// Update job fields or status
router.patch('/:id', async (req, res, next) => {
  try {
    const body = updateJobSchema.parse(req.body);
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const findParams = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];

    const existingRes = await query<{
      id: string;
      type: JobType;
      schedule: string;
      timezone: string;
      status: string;
      next_run_at: Date | null;
    }>(`SELECT * FROM jobs WHERE id = $1 ${tenantFilter}`, findParams);

    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const nextSchedule = body.schedule ?? existing.schedule;
    const nextTimezone = body.timezone ?? existing.timezone;
    const nextStatus = body.status ?? existing.status;

    if (body.schedule || body.timezone) {
      try {
        validateJobSchedule(existing.type, nextSchedule, nextTimezone);
      } catch (validationErr) {
        res.status(400).json({ error: (validationErr as Error).message });
        return;
      }
    }

    let nextRunAt = existing.next_run_at;
    if (nextStatus === 'active' && (body.schedule || body.timezone || body.status === 'active')) {
      nextRunAt = computeNextRunAt(existing.type, nextSchedule, nextTimezone, new Date(), true);
    } else if (nextStatus === 'disabled' || nextStatus === 'paused') {
      nextRunAt = null;
    }

    const updated = await query(
      `UPDATE jobs
       SET name = COALESCE($1, name),
           schedule = $2,
           timezone = $3,
           payload = COALESCE($4, payload),
           timeout_ms = COALESCE($5, timeout_ms),
           max_retries = COALESCE($6, max_retries),
           concurrency_limit = COALESCE($7, concurrency_limit),
           status = $8,
           next_run_at = $9,
           updated_at = NOW()
       WHERE id = $10
       RETURNING *`,
      [
        body.name ?? null,
        nextSchedule,
        nextTimezone,
        body.payload ? JSON.stringify(body.payload) : null,
        body.timeoutMs ?? null,
        body.maxRetries ?? null,
        body.concurrencyLimit ?? null,
        nextStatus,
        nextRunAt,
        existing.id,
      ],
    );

    res.json({ job: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Convenience status transitions: pause, resume, disable
router.post('/:id/pause', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];
    const resDb = await query(
      `UPDATE jobs SET status = 'paused', updated_at = NOW() WHERE id = $1 ${tenantFilter} RETURNING *`,
      params,
    );
    if (resDb.rowCount === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job: resDb.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/resume', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];
    const existingRes = await query<{ id: string; type: JobType; schedule: string; timezone: string }>(
      `SELECT id, type, schedule, timezone FROM jobs WHERE id = $1 ${tenantFilter}`,
      params,
    );
    const job = existingRes.rows[0];
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    const nextRunAt = computeNextRunAt(job.type, job.schedule, job.timezone, new Date(), true);
    const updated = await query(
      `UPDATE jobs SET status = 'active', next_run_at = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [nextRunAt, job.id],
    );
    res.json({ job: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/disable', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];
    const resDb = await query(
      `UPDATE jobs SET status = 'disabled', next_run_at = NULL, updated_at = NOW() WHERE id = $1 ${tenantFilter} RETURNING *`,
      params,
    );
    if (resDb.rowCount === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job: resDb.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Trigger manual job run immediately
router.post('/:id/trigger', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND j.tenant_id = $2';
    const params = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];
    const jobRes = await query<{
      id: string;
      tenant_id: string;
      name: string;
      type: JobType;
      payload: Record<string, unknown>;
      timeout_ms: number;
      max_retries: number;
      concurrency_limit: number;
      tenant_max_concurrency: number;
    }>(
      `SELECT j.*, t.max_concurrency AS tenant_max_concurrency
       FROM jobs j
       JOIN tenants t ON t.id = j.tenant_id
       WHERE j.id = $1 ${tenantFilter}`,
      params,
    );
    const job = jobRes.rows[0];
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const now = new Date();
    const executionId = `${job.id}:manual:${uuidv4().slice(0, 12)}`;
    const execRes = await query(
      `INSERT INTO job_executions (
         execution_id, job_id, tenant_id, status, attempt, max_retries, scheduled_at
       ) VALUES ($1, $2, $3, 'queued', 1, $4, $5)
       RETURNING *`,
      [executionId, job.id, job.tenant_id, job.max_retries, now],
    );

    await fairQueue.enqueue({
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
      scheduledAt: now.toISOString(),
      traceContext: injectTraceContext(),
    });

    jobsScheduledCounter.inc({ tenant_id: job.tenant_id, type: job.type });
    res.status(202).json({ execution: execRes.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params = req.auth!.role === 'Admin' ? [req.params.id] : [req.params.id, req.auth!.tenantId];
    const resDb = await query(`DELETE FROM jobs WHERE id = $1 ${tenantFilter} RETURNING id`, params);
    if (resDb.rowCount === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
