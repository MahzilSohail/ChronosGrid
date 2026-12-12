import { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Server, ShieldCheck } from 'lucide-react';
import {
  AdminTenant,
  ClusterHealth,
  fetchAdminTenants,
  fetchClusterHealth,
  fetchDeadLetterJobs,
  requeueDlqExecution,
  updateAdminTenant,
} from '../services/adminService';
import { JobExecution } from '../services/jobService';
import { StatusBadge } from '../components/StatusBadge';

export function AdminPage() {
  const [tenants, setTenants] = useState<AdminTenant[]>([]);
  const [dlq, setDlq] = useState<Array<JobExecution & { tenant_name?: string }>>([]);
  const [health, setHealth] = useState<ClusterHealth | null>(null);

  const load = useCallback(async () => {
    const [t, d, h] = await Promise.all([
      fetchAdminTenants(),
      fetchDeadLetterJobs(),
      fetchClusterHealth(),
    ]);
    setTenants(t);
    setDlq(d);
    setHealth(h);
  }, []);

  useEffect(() => {
    load().catch(() => {});
    const timer = setInterval(() => load().catch(() => {}), 8000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Admin Control Plane</h1>
        <p className="text-sm text-slate-400">
          Cluster health, multi-tenant fairness quotas, and Dead-Letter Queue recovery.
        </p>
      </div>

      {/* Cluster Health */}
      {health && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Cluster Status
            </div>
            <div className="mt-2 text-lg font-semibold capitalize text-white">{health.status}</div>
            <div className="mt-1 text-xs text-slate-400">
              DB: {health.dbOk ? 'OK' : 'DOWN'} · Redis: {health.redisOk ? 'OK' : 'DOWN'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="text-xs text-slate-400">Scheduler Leader Node</div>
            <div className="mt-2 truncate font-mono text-sm font-semibold text-indigo-300">
              {health.schedulerLeader || 'Electing...'}
            </div>
            <div className="mt-1 text-xs text-slate-500">Redis lease lock</div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Server className="h-4 w-4 text-sky-400" />
              Active Workers
            </div>
            <div className="mt-2 text-2xl font-bold text-white">{health.activeWorkers.length}</div>
            <div className="mt-1 text-xs text-slate-400">
              {health.activeWorkers.reduce((s, w) => s + w.activeJobs, 0)} jobs running
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="text-xs text-slate-400">Dead-Letter Queue</div>
            <div className="mt-2 text-2xl font-bold text-rose-400">{dlq.length}</div>
            <div className="mt-1 text-xs text-slate-500">Requires inspection or requeue</div>
          </div>
        </div>
      )}

      {/* Tenants & Quota Management */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3 text-sm font-semibold text-white">
          All Tenants & Fairness Quotas
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Tenant</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Jobs</th>
              <th className="px-4 py-2.5">Executions (Failed)</th>
              <th className="px-4 py-2.5">Concurrency Usage</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {tenants.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-3">
                  <div className="font-medium text-white">{t.name}</div>
                  <div className="font-mono text-xs text-slate-500">{t.slug}</div>
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={t.status} />
                </td>
                <td className="px-4 py-3 text-slate-300">{t.job_count}</td>
                <td className="px-4 py-3 text-slate-300">
                  {t.execution_count}{' '}
                  <span className="text-rose-400">({t.failed_count})</span>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-indigo-300">
                  {t.active_concurrency} / {t.max_concurrency}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={async () => {
                      await updateAdminTenant(t.id, {
                        status: t.status === 'active' ? 'suspended' : 'active',
                      });
                      load();
                    }}
                    className={`rounded-lg border px-3 py-1 text-xs font-medium ${
                      t.status === 'active'
                        ? 'border-rose-500/40 text-rose-300 hover:bg-rose-950/60'
                        : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/60'
                    }`}
                  >
                    {t.status === 'active' ? 'Suspend' : 'Reactivate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Dead-Letter Queue */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3 text-sm font-semibold text-white">
          Dead-Letter Queue (Failed After Max Retries)
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Job</th>
              <th className="px-4 py-2.5">Tenant</th>
              <th className="px-4 py-2.5">Attempts</th>
              <th className="px-4 py-2.5">Error</th>
              <th className="px-4 py-2.5 text-right">Recovery</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {dlq.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Dead-letter queue is empty.
                </td>
              </tr>
            ) : (
              dlq.map((item) => (
                <tr key={item.execution_id}>
                  <td className="px-4 py-3 font-medium text-white">{item.job_name}</td>
                  <td className="px-4 py-3 text-xs text-slate-400">{item.tenant_name}</td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {item.attempt} / {item.max_retries + 1}
                  </td>
                  <td className="max-w-md truncate px-4 py-3 font-mono text-xs text-rose-300">
                    {item.error || 'Unknown error'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={async () => {
                        await requeueDlqExecution(item.execution_id);
                        load();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-950/40 px-3 py-1 text-xs font-medium text-indigo-300 hover:bg-indigo-900/50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Re-queue
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
