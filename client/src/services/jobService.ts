import { apiFetch, getApiBaseUrl, getToken } from '../config/api';

export interface Job {
  id: string;
  tenant_id: string;
  tenant_name?: string;
  name: string;
  type: 'cron' | 'interval' | 'one_off';
  schedule: string;
  timezone: string;
  payload: Record<string, unknown>;
  timeout_ms: number;
  max_retries: number;
  concurrency_limit: number;
  status: 'active' | 'paused' | 'disabled' | 'completed';
  next_run_at: string | null;
  last_run_at: string | null;
  created_at: string;
}

export interface JobExecution {
  id: string;
  execution_id: string;
  job_id: string;
  tenant_id: string;
  job_name?: string;
  job_type?: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'timed_out' | 'cancelled' | 'dead_letter';
  attempt: number;
  max_retries: number;
  worker_id: string | null;
  scheduled_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  result: Record<string, unknown> | null;
  error: string | null;
  trace_id: string | null;
  created_at: string;
}

export interface ExecutionLog {
  id: string;
  execution_id: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  timestamp: string;
}

export async function listJobs(filters: {
  status?: string;
  type?: string;
  tenantId?: string;
  from?: string;
  to?: string;
  search?: string;
} = {}): Promise<Job[]> {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v) params.set(k, v);
  });
  const qs = params.toString();
  const data = await apiFetch<{ jobs: Job[] }>(`/jobs${qs ? `?${qs}` : ''}`);
  return data.jobs;
}

export async function createJob(input: {
  name: string;
  type: 'cron' | 'interval' | 'one_off';
  schedule: string;
  timezone: string;
  payload: Record<string, unknown>;
  timeoutMs: number;
  maxRetries: number;
  concurrencyLimit: number;
}): Promise<Job> {
  const data = await apiFetch<{ job: Job }>('/jobs', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.job;
}

export async function getJobDetails(id: string): Promise<{ job: Job; executions: JobExecution[] }> {
  return apiFetch<{ job: Job; executions: JobExecution[] }>(`/jobs/${id}`);
}

export async function pauseJob(id: string): Promise<Job> {
  const data = await apiFetch<{ job: Job }>(`/jobs/${id}/pause`, { method: 'POST' });
  return data.job;
}

export async function resumeJob(id: string): Promise<Job> {
  const data = await apiFetch<{ job: Job }>(`/jobs/${id}/resume`, { method: 'POST' });
  return data.job;
}

export async function disableJob(id: string): Promise<Job> {
  const data = await apiFetch<{ job: Job }>(`/jobs/${id}/disable`, { method: 'POST' });
  return data.job;
}

export async function triggerJob(id: string): Promise<JobExecution> {
  const data = await apiFetch<{ execution: JobExecution }>(`/jobs/${id}/trigger`, {
    method: 'POST',
  });
  return data.execution;
}

export async function deleteJob(id: string): Promise<void> {
  await apiFetch(`/jobs/${id}`, { method: 'DELETE' });
}

export async function cancelExecution(executionId: string): Promise<void> {
  await apiFetch(`/executions/${encodeURIComponent(executionId)}/cancel`, { method: 'POST' });
}

export async function fetchExecutionLogs(executionId: string): Promise<ExecutionLog[]> {
  const data = await apiFetch<{ logs: ExecutionLog[] }>(
    `/executions/${encodeURIComponent(executionId)}/logs`,
  );
  return data.logs;
}

export function getLogExportUrl(executionId: string, format: 'csv' | 'json'): string {
  const token = getToken() || '';
  return `${getApiBaseUrl()}/executions/${encodeURIComponent(executionId)}/logs?format=${format}&token=${encodeURIComponent(token)}`;
}

export function getLogStreamUrl(executionId: string): string {
  const token = getToken() || '';
  return `${getApiBaseUrl()}/executions/${encodeURIComponent(executionId)}/logs/stream?token=${encodeURIComponent(token)}`;
}
