import { apiFetch } from '../config/api';

export interface MetricsSummaryResponse {
  summary: {
    total: number;
    completed: number;
    failed: number;
    deadLetter: number;
    running: number;
    queued: number;
    avgDurationMs: number;
    successRate: number;
    failureRate: number;
  };
  queueDepth: {
    ready: number;
    delayed: number;
    dlq: number;
    total: number;
  };
  alert: {
    active: boolean;
    threshold: number;
    currentFailureRate: number;
    message: string | null;
  };
  timeSeries: Array<{
    bucket: string;
    completed: number;
    failed: number;
    avgDurationMs: number;
  }>;
}

export interface TenantUsageResponse {
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: string;
    max_concurrency: number;
    rate_limit_per_min: number;
  };
  jobs: { total: number; active: number; paused: number };
  executions: { total: number; completed24h: number; failed24h: number };
  activeConcurrency: number;
}

export async function fetchMetricsSummary(): Promise<MetricsSummaryResponse> {
  return apiFetch<MetricsSummaryResponse>('/metrics/summary');
}

export async function fetchTenantUsage(): Promise<TenantUsageResponse> {
  return apiFetch<TenantUsageResponse>('/metrics/usage');
}
