import client from 'prom-client';

export const register = new client.Registry();

client.collectDefaultMetrics({ register, prefix: 'djs_' });

export const jobsScheduledCounter = new client.Counter({
  name: 'jobs_scheduled_total',
  help: 'Total number of job executions scheduled onto the queue',
  labelNames: ['tenant_id', 'type'] as const,
  registers: [register],
});

export const jobsCompletedCounter = new client.Counter({
  name: 'jobs_completed_total',
  help: 'Total number of completed job executions',
  labelNames: ['tenant_id', 'type'] as const,
  registers: [register],
});

export const jobsFailedCounter = new client.Counter({
  name: 'jobs_failed_total',
  help: 'Total number of failed job executions',
  labelNames: ['tenant_id', 'type'] as const,
  registers: [register],
});

export const queueDepthGauge = new client.Gauge({
  name: 'queue_depth',
  help: 'Current number of pending jobs in the distributed fair queue',
  registers: [register],
});

export const schedulerIsLeaderGauge = new client.Gauge({
  name: 'scheduler_is_leader',
  help: '1 if this scheduler node currently holds the leader lock, 0 otherwise',
  labelNames: ['node_id'] as const,
  registers: [register],
});

export const schedulerPollDuration = new client.Histogram({
  name: 'scheduler_poll_duration_seconds',
  help: 'Duration of scheduler due-job poll & enqueue cycles',
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

export const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests processed by the API server',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [register],
});

export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});
