import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const env = {
  WORKER_ID: process.env.WORKER_ID || `worker-${process.pid}`,
  WORKER_CONCURRENCY: Number(process.env.WORKER_CONCURRENCY || 10),
  WORKER_METRICS_PORT: Number(process.env.WORKER_METRICS_PORT || 9102),
  DATABASE_URL:
    process.env.DATABASE_URL || 'postgresql://scheduler:scheduler_pass@localhost:5432/job_scheduler',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME || 'job-scheduler-worker',
  OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '',
};
