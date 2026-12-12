import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { initOtel, shutdownOtel } from './config/otel.js';
import { env } from './config/env.js';
import { checkDbHealth } from './config/db.js';
import { checkRedisHealth } from './config/redis.js';
import { runMigrations } from './data/migrate.js';
import { swaggerDocument } from './config/swagger.js';
import {
  httpRequestDuration,
  httpRequestsTotal,
  register,
} from './services/metricsService.js';
import { errorHandler } from './middleware/errorHandler.js';
import { DistributedScheduler } from './jobs/scheduler.js';

import authRoutes from './routes/auth.js';
import jobRoutes from './routes/jobs.js';
import executionRoutes from './routes/executions.js';
import metricsRoutes from './routes/metrics.js';
import adminRoutes from './routes/admin.js';

initOtel(env.OTEL_SERVICE_NAME);

export function createApp() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  // Prometheus HTTP instrumentation
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
      const labels = {
        method: req.method,
        route,
        status: String(res.statusCode),
      };
      httpRequestsTotal.inc(labels);
      httpRequestDuration.observe(labels, durationSec);
    });
    next();
  });

  app.get('/health', async (_req, res) => {
    const [dbOk, redisOk] = await Promise.all([checkDbHealth(), checkRedisHealth()]);
    const ok = dbOk && redisOk;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', dbOk, redisOk });
  });

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
  app.use('/api/auth', authRoutes);
  app.use('/api/jobs', jobRoutes);
  app.use('/api/executions', executionRoutes);
  app.use('/api/metrics', metricsRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(errorHandler);
  return app;
}

async function start(): Promise<void> {
  await runMigrations();
  const app = createApp();

  let scheduler: DistributedScheduler | null = null;
  if (env.ENABLE_EMBEDDED_SCHEDULER) {
    scheduler = new DistributedScheduler();
    scheduler.start();
  }

  const server = app.listen(env.PORT, () => {
    console.log(`[server] API listening on http://localhost:${env.PORT}`);
    console.log(`[server] Swagger docs at http://localhost:${env.PORT}/api/docs`);
  });

  const shutdown = async () => {
    if (scheduler) {
      await scheduler.stop();
    }
    server.close();
    await shutdownOtel();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.env.NODE_ENV !== 'test') {
  start().catch((err) => {
    console.error('[server] Fatal startup error:', err);
    process.exit(1);
  });
}
