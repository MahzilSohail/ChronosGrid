import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { query } from '../config/db.js';
import { redis, redisSub } from '../config/redis.js';
import { FairQueue, QUEUE_KEYS } from '../queues/fairQueue.js';

const router = Router();
const fairQueue = new FairQueue(redis);

router.use(authenticate);

// List executions with tenant isolation
router.get('/', async (req, res, next) => {
  try {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (req.auth!.role !== 'Admin') {
      params.push(req.auth!.tenantId);
      conditions.push(`e.tenant_id = $${params.length}`);
    }
    if (typeof req.query.jobId === 'string' && req.query.jobId) {
      params.push(req.query.jobId);
      conditions.push(`e.job_id = $${params.length}`);
    }
    if (typeof req.query.status === 'string' && req.query.status) {
      params.push(req.query.status);
      conditions.push(`e.status = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    params.push(limit);

    const result = await query(
      `SELECT e.*, j.name AS job_name, j.type AS job_type
       FROM job_executions e
       JOIN jobs j ON j.id = e.job_id
       ${whereClause}
       ORDER BY e.created_at DESC
       LIMIT $${params.length}`,
      params,
    );
    res.json({ executions: result.rows });
  } catch (err) {
    next(err);
  }
});

// Get single execution
router.get('/:executionId', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND e.tenant_id = $2';
    const params =
      req.auth!.role === 'Admin'
        ? [req.params.executionId]
        : [req.params.executionId, req.auth!.tenantId];

    const result = await query(
      `SELECT e.*, j.name AS job_name, j.type AS job_type
       FROM job_executions e
       JOIN jobs j ON j.id = e.job_id
       WHERE e.execution_id = $1 ${tenantFilter}`,
      params,
    );
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Execution not found' });
      return;
    }
    res.json({ execution: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Cancel running or queued execution
router.post('/:executionId/cancel', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params =
      req.auth!.role === 'Admin'
        ? [req.params.executionId]
        : [req.params.executionId, req.auth!.tenantId];

    const execRes = await query<{ execution_id: string; status: string }>(
      `SELECT execution_id, status FROM job_executions WHERE execution_id = $1 ${tenantFilter}`,
      params,
    );
    const exec = execRes.rows[0];
    if (!exec) {
      res.status(404).json({ error: 'Execution not found' });
      return;
    }

    if (exec.status === 'queued') {
      await query(
        `UPDATE job_executions SET status = 'cancelled', finished_at = NOW() WHERE execution_id = $1`,
        [exec.execution_id],
      );
    }
    await redis.set(`exec:cancelled:${exec.execution_id}`, '1', 'EX', 3600);
    await fairQueue.publishCancellation(exec.execution_id);
    res.json({ cancelled: true, executionId: exec.execution_id });
  } catch (err) {
    next(err);
  }
});

// Fetch persisted logs with CSV or JSON export
router.get('/:executionId/logs', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params =
      req.auth!.role === 'Admin'
        ? [req.params.executionId]
        : [req.params.executionId, req.auth!.tenantId];

    const logsRes = await query<{
      id: string;
      execution_id: string;
      level: string;
      message: string;
      timestamp: string;
    }>(
      `SELECT id, execution_id, level, message, timestamp
       FROM execution_logs
       WHERE execution_id = $1 ${tenantFilter}
       ORDER BY timestamp ASC, id ASC`,
      params,
    );

    const format = req.query.format;
    if (format === 'csv') {
      const header = 'id,execution_id,level,timestamp,message\n';
      const rows = logsRes.rows
        .map((r) => {
          const escaped = `"${String(r.message).replace(/"/g, '""')}"`;
          return `${r.id},${r.execution_id},${r.level},${new Date(r.timestamp).toISOString()},${escaped}`;
        })
        .join('\n');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="logs-${req.params.executionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv"`,
      );
      res.send(header + rows);
      return;
    }

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="logs-${req.params.executionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json"`,
      );
      res.send(JSON.stringify(logsRes.rows, null, 2));
      return;
    }

    res.json({ logs: logsRes.rows });
  } catch (err) {
    next(err);
  }
});

// Live log streaming via Server-Sent Events (SSE) backed by Redis Pub/Sub
router.get('/:executionId/logs/stream', async (req, res, next) => {
  try {
    const tenantFilter = req.auth!.role === 'Admin' ? '' : 'AND tenant_id = $2';
    const params =
      req.auth!.role === 'Admin'
        ? [req.params.executionId]
        : [req.params.executionId, req.auth!.tenantId];

    const execRes = await query(
      `SELECT execution_id FROM job_executions WHERE execution_id = $1 ${tenantFilter}`,
      params,
    );
    if (execRes.rowCount === 0) {
      res.status(404).json({ error: 'Execution not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const channel = QUEUE_KEYS.logChannel(req.params.executionId);
    const sub = redisSub.duplicate();

    const onMessage = (ch: string, message: string) => {
      if (ch === channel) {
        res.write(`data: ${message}\n\n`);
      }
    };

    sub.on('message', onMessage);
    await sub.subscribe(channel);

    // Send keep-alive heartbeat every 15s
    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 15000);

    req.on('close', async () => {
      clearInterval(heartbeat);
      sub.off('message', onMessage);
      await sub.unsubscribe(channel).catch(() => {});
      sub.disconnect();
      res.end();
    });
  } catch (err) {
    next(err);
  }
});

export default router;
