import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pause, Play, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import {
  deleteJob,
  disableJob,
  Job,
  listJobs,
  pauseJob,
  resumeJob,
  triggerJob,
} from '../services/jobService';
import { fetchMetricsSummary, MetricsSummaryResponse } from '../services/metricsService';
import { StatusBadge } from '../components/StatusBadge';
import { JobFormModal } from '../components/JobFormModal';
import { AlertBanner } from '../components/AlertBanner';

export function DashboardPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [metrics, setMetrics] = useState<MetricsSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [jobsData, metricsData] = await Promise.all([
        listJobs({
          status: statusFilter || undefined,
          type: typeFilter || undefined,
          search: search || undefined,
          from: fromDate ? new Date(fromDate).toISOString() : undefined,
        }),
        fetchMetricsSummary().catch(() => null),
      ]);
      setJobs(jobsData);
      if (metricsData) setMetrics(metricsData);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, typeFilter, search, fromDate]);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 10_000);
    return () => clearInterval(timer);
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Scheduled Jobs</h1>
          <p className="text-sm text-slate-400">
            Define cron, interval, and one-off jobs with distributed leader scheduling.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={loadData}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" />
            New Job
          </button>
        </div>
      </div>

      {metrics && <AlertBanner active={metrics.alert.active} message={metrics.alert.message} />}

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-4">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search job name..."
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
        >
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="disabled">Disabled</option>
          <option value="completed">Completed</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
        >
          <option value="">All Types</option>
          <option value="cron">Cron</option>
          <option value="interval">Interval</option>
          <option value="one_off">One-off</option>
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {/* Jobs Table */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Job Name</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Schedule</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Run</th>
              <th className="px-4 py-3">Next Run</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {loading && jobs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                  Loading jobs...
                </td>
              </tr>
            ) : jobs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                  No jobs match your filters. Click <span className="text-indigo-400">New Job</span>{' '}
                  to create one.
                </td>
              </tr>
            ) : (
              jobs.map((job) => (
                <tr key={job.id} className="transition hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <Link
                      to={`/jobs/${job.id}`}
                      className="font-medium text-indigo-300 hover:text-indigo-200 hover:underline"
                    >
                      {job.name}
                    </Link>
                    {job.tenant_name && (
                      <div className="text-xs text-slate-500">{job.tenant_name}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">{job.type}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">
                    {job.schedule}{' '}
                    <span className="text-slate-500">({job.timezone})</span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={job.status} />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {job.last_run_at ? new Date(job.last_run_at).toLocaleString() : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {job.next_run_at ? new Date(job.next_run_at).toLocaleString() : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        title="Trigger Now"
                        onClick={async () => {
                          await triggerJob(job.id);
                          loadData();
                        }}
                        className="rounded-md border border-slate-700 p-1.5 text-amber-400 hover:bg-slate-800"
                      >
                        <Zap className="h-3.5 w-3.5" />
                      </button>
                      {job.status === 'active' ? (
                        <button
                          title="Pause"
                          onClick={async () => {
                            await pauseJob(job.id);
                            loadData();
                          }}
                          className="rounded-md border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                        >
                          <Pause className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          title="Resume"
                          onClick={async () => {
                            await resumeJob(job.id);
                            loadData();
                          }}
                          className="rounded-md border border-slate-700 p-1.5 text-emerald-400 hover:bg-slate-800"
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {job.status !== 'disabled' && (
                        <button
                          title="Disable"
                          onClick={async () => {
                            await disableJob(job.id);
                            loadData();
                          }}
                          className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-400 hover:bg-slate-800"
                        >
                          Disable
                        </button>
                      )}
                      <button
                        title="Delete"
                        onClick={async () => {
                          await deleteJob(job.id);
                          loadData();
                        }}
                        className="rounded-md border border-slate-700 p-1.5 text-rose-400 hover:bg-slate-800"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <JobFormModal open={modalOpen} onClose={() => setModalOpen(false)} onCreated={loadData} />
    </div>
  );
}
