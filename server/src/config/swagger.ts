export const swaggerDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Distributed Job Scheduler & Observability API',
    version: '1.0.0',
    description:
      'Multi-tenant distributed job scheduling platform with Redis leader election, fair queuing, retries with exponential backoff & jitter, DLQ, OpenTelemetry tracing, and Prometheus metrics.',
  },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: {
      BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
    },
  },
  security: [{ BearerAuth: [] }, { ApiKeyAuth: [] }],
  paths: {
    '/auth/register': {
      post: {
        summary: 'Register a new user and tenant workspace',
        security: [],
        responses: { '201': { description: 'User created with JWT token' } },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate and obtain a JWT token',
        security: [],
        responses: { '200': { description: 'Authenticated' } },
      },
    },
    '/auth/api-keys': {
      get: { summary: 'List API keys for current tenant', responses: { '200': { description: 'OK' } } },
      post: { summary: 'Create a new hashed API key', responses: { '201': { description: 'Created' } } },
    },
    '/jobs': {
      get: {
        summary: 'List jobs (filterable by status, type, date range, search)',
        responses: { '200': { description: 'List of jobs' } },
      },
      post: {
        summary: 'Create a cron, interval, or one_off job',
        responses: { '201': { description: 'Job created' } },
      },
    },
    '/jobs/{id}': {
      get: { summary: 'Get job details and execution history', responses: { '200': { description: 'OK' } } },
      patch: { summary: 'Update job configuration', responses: { '200': { description: 'Updated' } } },
      delete: { summary: 'Delete job', responses: { '200': { description: 'Deleted' } } },
    },
    '/jobs/{id}/trigger': {
      post: { summary: 'Trigger a manual job execution immediately', responses: { '202': { description: 'Queued' } } },
    },
    '/jobs/{id}/pause': { post: { summary: 'Pause job', responses: { '200': { description: 'Paused' } } } },
    '/jobs/{id}/resume': { post: { summary: 'Resume job', responses: { '200': { description: 'Resumed' } } } },
    '/jobs/{id}/disable': { post: { summary: 'Disable job', responses: { '200': { description: 'Disabled' } } } },
    '/executions/{executionId}/logs': {
      get: { summary: 'Fetch execution logs (JSON or ?format=csv)', responses: { '200': { description: 'Logs' } } },
    },
    '/executions/{executionId}/logs/stream': {
      get: { summary: 'Stream live execution logs via SSE', responses: { '200': { description: 'Event stream' } } },
    },
    '/executions/{executionId}/cancel': {
      post: { summary: 'Cancel queued or running execution', responses: { '200': { description: 'Cancelled' } } },
    },
    '/metrics/summary': {
      get: { summary: 'Dashboard summary KPIs, failure alerts, and 24h time-series', responses: { '200': { description: 'OK' } } },
    },
    '/metrics/usage': {
      get: { summary: 'Current tenant quota and usage report', responses: { '200': { description: 'OK' } } },
    },
    '/admin/tenants': {
      get: { summary: 'Admin: list all tenants and quota usage', responses: { '200': { description: 'OK' } } },
    },
    '/admin/dlq': {
      get: { summary: 'Admin: inspect dead-letter queue jobs', responses: { '200': { description: 'OK' } } },
    },
    '/admin/dlq/{executionId}/requeue': {
      post: { summary: 'Admin: re-queue a dead-letter execution', responses: { '202': { description: 'Re-queued' } } },
    },
    '/admin/health': {
      get: { summary: 'Admin: cluster health, leader node, active workers', responses: { '200': { description: 'OK' } } },
    },
  },
};
