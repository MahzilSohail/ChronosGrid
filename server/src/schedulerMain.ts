import express from 'express';
import { initOtel, shutdownOtel } from './config/otel.js';
import { env } from './config/env.js';
import { runMigrations } from './data/migrate.js';
import { DistributedScheduler } from './jobs/scheduler.js';
import { register } from './services/metricsService.js';
import { checkDbHealth } from './config/db.js';
import { checkRedisHealth } from './config/redis.js';

initOtel(`job-scheduler-${env.SCHEDULER_NODE_ID}`);

async function main(): Promise<void> {
  await runMigrations();

  const scheduler = new DistributedScheduler();
  scheduler.start();

  // Lightweight HTTP server for Prometheus /metrics & /health on standalone scheduler nodes
  const app = express();
  app.get('/health', async (_req, res) => {
    const [dbOk, redisOk, leader] = await Promise.all([
      checkDbHealth(),
      checkRedisHealth(),
      scheduler.getCurrentLeader(),
    ]);
    const ok = dbOk && redisOk;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      nodeId: env.SCHEDULER_NODE_ID,
      currentLeader: leader,
      dbOk,
      redisOk,
    });
  });

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  const server = app.listen(env.SCHEDULER_METRICS_PORT, () => {
    console.log(
      `[scheduler:${env.SCHEDULER_NODE_ID}] Metrics & health listening on :${env.SCHEDULER_METRICS_PORT}`,
    );
  });

  const shutdown = async () => {
    await scheduler.stop();
    server.close();
    await shutdownOtel();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[scheduler] Fatal startup error:', err);
  process.exit(1);
});
