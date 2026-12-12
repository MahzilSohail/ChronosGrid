import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const env = {
  PORT: Number(process.env.PORT || 4000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  JWT_SECRET: process.env.JWT_SECRET || 'dev-insecure-secret-change-in-prod',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5173',
  DATABASE_URL:
    process.env.DATABASE_URL || 'postgresql://scheduler:scheduler_pass@localhost:5432/job_scheduler',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  SCHEDULER_NODE_ID: process.env.SCHEDULER_NODE_ID || `scheduler-${process.pid}`,
  LEADER_LOCK_TTL_MS: Number(process.env.LEADER_LOCK_TTL_MS || 10000),
  SCHEDULER_POLL_INTERVAL_MS: Number(process.env.SCHEDULER_POLL_INTERVAL_MS || 1000),
  SCHEDULER_BATCH_SIZE: Number(process.env.SCHEDULER_BATCH_SIZE || 100),
  SCHEDULER_METRICS_PORT: Number(process.env.SCHEDULER_METRICS_PORT || 9101),
  ENABLE_EMBEDDED_SCHEDULER: process.env.ENABLE_EMBEDDED_SCHEDULER !== 'false',
  FAILURE_RATE_ALERT_THRESHOLD: Number(process.env.FAILURE_RATE_ALERT_THRESHOLD || 0.25),
  OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME || 'job-scheduler-server',
  OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '',
};
