import client from 'prom-client';

export const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: 'djs_worker_' });

export const workerJobsCompleted = new client.Counter({
  name: 'jobs_completed_total',
  help: 'Total jobs completed by worker',
  labelNames: ['tenant_id', 'type', 'worker_id'] as const,
  registers: [register],
});

export const workerJobsFailed = new client.Counter({
  name: 'jobs_failed_total',
  help: 'Total jobs failed on worker',
  labelNames: ['tenant_id', 'type', 'worker_id'] as const,
  registers: [register],
});

export const workerJobsRetried = new client.Counter({
  name: 'jobs_retried_total',
  help: 'Total job retries scheduled',
  labelNames: ['tenant_id', 'worker_id'] as const,
  registers: [register],
});

export const workerJobsDlq = new client.Counter({
  name: 'jobs_dlq_total',
  help: 'Total jobs sent to Dead Letter Queue',
  labelNames: ['tenant_id', 'worker_id'] as const,
  registers: [register],
});

export const workerJobDuration = new client.Histogram({
  name: 'job_execution_duration_seconds',
  help: 'Job execution duration in seconds',
  labelNames: ['tenant_id', 'type'] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
  registers: [register],
});

export const workerActiveSlots = new client.Gauge({
  name: 'worker_active_jobs',
  help: 'Number of jobs currently executing on this worker',
  labelNames: ['worker_id'] as const,
  registers: [register],
});
