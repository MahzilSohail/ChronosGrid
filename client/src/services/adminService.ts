import { apiFetch } from '../config/api';
import { JobExecution } from './jobService';

export interface AdminTenant {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  max_concurrency: number;
  rate_limit_per_min: number;
  job_count: number;
  execution_count: number;
  failed_count: number;
  active_concurrency: number;
  created_at: string;
}

export interface ClusterHealth {
  status: string;
  dbOk: boolean;
  redisOk: boolean;
  schedulerLeader: string | null;
  queueDepth: { ready: number; delayed: number; dlq: number; total: number };
  activeWorkers: Array<{
    workerId: string;
    activeJobs: number;
    concurrency: number;
    lastSeenAt: string;
  }>;
}

export async function fetchAdminTenants(): Promise<AdminTenant[]> {
  const data = await apiFetch<{ tenants: AdminTenant[] }>('/admin/tenants');
  return data.tenants;
}

export async function updateAdminTenant(
  id: string,
  payload: { status?: 'active' | 'suspended'; maxConcurrency?: number; rateLimitPerMin?: number },
): Promise<void> {
  await apiFetch(`/admin/tenants/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function fetchDeadLetterJobs(): Promise<
  Array<JobExecution & { tenant_name?: string }>
> {
  const data = await apiFetch<{ deadLetterJobs: Array<JobExecution & { tenant_name?: string }> }>(
    '/admin/dlq',
  );
  return data.deadLetterJobs;
}

export async function requeueDlqExecution(executionId: string): Promise<void> {
  await apiFetch(`/admin/dlq/${encodeURIComponent(executionId)}/requeue`, { method: 'POST' });
}

export async function fetchClusterHealth(): Promise<ClusterHealth> {
  return apiFetch<ClusterHealth>('/admin/health');
}
