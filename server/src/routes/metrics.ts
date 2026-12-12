import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { query } from '../config/db.js';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { FairQueue } from '../queues/fairQueue.js';

const router = Router();
const fairQueue = new FairQueue(redis);

router.use(authenticate);

router.get('/summary', async (req, res, next) => {
  try {
    const isAdmin = req.auth!.role === 'Admin';
    const tenantParam = isAdmin && typeof req.query.tenantId === 'string' && req.query.tenantId
      ? req.query.tenantId
      : isAdmin
        ? null
        : req.auth!.tenantId;

    const where = tenantParam ? 'WHERE tenant_id = $1' : '';
    const params = tenantParam ? [tenantParam] : [];

    const [summaryRes, seriesRes, queueDepth] = await Promise.all([
      query<{
        total: string;
        completed: string;
        failed: string;
        dead_letter: string;
        running: string;
        queued: string;
        avg_duration_ms: string | null;
      }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE status = 'completed')::text AS completed,
           COUNT(*) FILTER (WHERE status IN ('failed', 'timed_out', 'dead_letter'))::text AS failed,
           COUNT(*) FILTER (WHERE status = 'dead_letter')::text AS dead_letter,
           COUNT(*) FILTER (WHERE status = 'running')::text AS running,
           COUNT(*) FILTER (WHERE status = 'queued')::text AS queued,
           ROUND(AVG(duration_ms))::text AS avg_duration_ms
         FROM job_executions
         ${where}`,
        params,
      ),
      query<{
        bucket: string;
        completed: string;
        failed: string;
        avg_duration_ms: string | null;
      }>(
        `SELECT
           date_trunc('hour', created_at) AS bucket,
           COUNT(*) FILTER (WHERE status = 'completed')::text AS completed,
           COUNT(*) FILTER (WHERE status IN ('failed', 'timed_out', 'dead_letter'))::text AS failed,
           ROUND(AVG(duration_ms))::text AS avg_duration_ms
         FROM job_executions
         ${where ? `${where} AND` : 'WHERE'} created_at >= NOW() - INTERVAL '24 hours'
         GROUP BY bucket
         ORDER BY bucket ASC`,
        params,
      ),
      fairQueue.getQueueDepth(),
    ]);

    const s = summaryRes.rows[0];
    const total = Number(s?.total || 0);
    const completed = Number(s?.completed || 0);
    const failed = Number(s?.failed || 0);
    const finished = completed + failed;
    const successRate = finished > 0 ? completed / finished : 1;
    const failureRate = finished > 0 ? failed / finished : 0;

    const alertActive = finished >= 5 && failureRate > env.FAILURE_RATE_ALERT_THRESHOLD;

    res.json({
      summary: {
        total,
        completed,
        failed,
        deadLetter: Number(s?.dead_letter || 0),
        running: Number(s?.running || 0),
        queued: Number(s?.queued || 0),
        avgDurationMs: Number(s?.avg_duration_ms || 0),
        successRate,
        failureRate,
      },
      queueDepth,
      alert: {
        active: alertActive,
        threshold: env.FAILURE_RATE_ALERT_THRESHOLD,
        currentFailureRate: failureRate,
        message: alertActive
          ? `Failure rate (${(failureRate * 100).toFixed(1)}%) exceeded threshold (${(env.FAILURE_RATE_ALERT_THRESHOLD * 100).toFixed(0)}%)`
          : null,
      },
      timeSeries: seriesRes.rows.map((r) => ({
        bucket: r.bucket,
        completed: Number(r.completed),
        failed: Number(r.failed),
        avgDurationMs: Number(r.avg_duration_ms || 0),
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/usage', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId;
    const [tenantRes, jobsRes, execRes, activeConcurrency] = await Promise.all([
      query(
        `SELECT id, name, slug, status, max_concurrency, rate_limit_per_min, created_at
         FROM tenants WHERE id = $1`,
        [tenantId],
      ),
      query<{ total_jobs: string; active_jobs: string; paused_jobs: string }>(
        `SELECT
           COUNT(*)::text AS total_jobs,
           COUNT(*) FILTER (WHERE status = 'active')::text AS active_jobs,
           COUNT(*) FILTER (WHERE status = 'paused')::text AS paused_jobs
         FROM jobs WHERE tenant_id = $1`,
        [tenantId],
      ),
      query<{ total_executions: string; completed_24h: string; failed_24h: string }>(
        `SELECT
           COUNT(*)::text AS total_executions,
           COUNT(*) FILTER (WHERE status = 'completed' AND created_at >= NOW() - INTERVAL '24 hours')::text AS completed_24h,
           COUNT(*) FILTER (WHERE status IN ('failed', 'timed_out', 'dead_letter') AND created_at >= NOW() - INTERVAL '24 hours')::text AS failed_24h
         FROM job_executions WHERE tenant_id = $1`,
        [tenantId],
      ),
      redis.get(`concurrency:tenant:${tenantId}`),
    ]);

    res.json({
      tenant: tenantRes.rows[0],
      jobs: {
        total: Number(jobsRes.rows[0]?.total_jobs || 0),
        active: Number(jobsRes.rows[0]?.active_jobs || 0),
        paused: Number(jobsRes.rows[0]?.paused_jobs || 0),
      },
      executions: {
        total: Number(execRes.rows[0]?.total_executions || 0),
        completed24h: Number(execRes.rows[0]?.completed_24h || 0),
        failed24h: Number(execRes.rows[0]?.failed_24h || 0),
      },
      activeConcurrency: Number(activeConcurrency || 0),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
