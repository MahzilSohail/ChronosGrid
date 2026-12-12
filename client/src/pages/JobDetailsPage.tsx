import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, Zap } from 'lucide-react';
import {
  cancelExecution,
  getJobDetails,
  Job,
  JobExecution,
  triggerJob,
} from '../services/jobService';
import { StatusBadge } from '../components/StatusBadge';
import { LogViewer } from '../components/LogViewer';

export function JobDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [executions, setExecutions] = useState<JobExecution[]>([]);
  const [selectedExecId, setSelectedExecId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const data = await getJobDetails(id);
      setJob(data.job);
      setExecutions(data.executions);
      if (!selectedExecId && data.executions.length > 0) {
        setSelectedExecId(data.executions[0].execution_id);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }, [id, selectedExecId]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  if (error) {
    return <div className="text-rose-400">Error loading job: {error}</div>;
  }
  if (!job) {
    return <div className="text-slate-400">Loading job details...</div>;
  }

  const selectedExec = executions.find((e) => e.execution_id === selectedExecId);
  const isLive = selectedExec?.status === 'running' || selectedExec?.status === 'queued';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-white">{job.name}</h1>
              <StatusBadge status={job.status} />
            </div>
            <p className="font-mono text-xs text-slate-400">
              {job.type} · {job.schedule} ({job.timezone}) · timeout {job.timeout_ms}ms · max{' '}
              {job.max_retries} retries · concurrency {job.concurrency_limit}
            </p>
          </div>
        </div>

        <button
          onClick={async () => {
            const exec = await triggerJob(job.id);
            setSelectedExecId(exec.execution_id);
            load();
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          <Zap className="h-4 w-4" />
          Trigger Run
        </button>
      </div>

      {/* Payload Preview */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Job Payload
        </div>
        <pre className="overflow-x-auto font-mono text-xs text-slate-200">
          {JSON.stringify(job.payload, null, 2)}
        </pre>
      </div>

      {/* Execution History */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3 text-sm font-semibold text-white">
          Execution History
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Execution ID</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Attempt</th>
              <th className="px-4 py-2.5">Worker</th>
              <th className="px-4 py-2.5">Duration</th>
              <th className="px-4 py-2.5">Started</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {executions.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No executions yet.
                </td>
              </tr>
            ) : (
              executions.map((exec) => (
                <tr
                  key={exec.execution_id}
                  onClick={() => setSelectedExecId(exec.execution_id)}
                  className={`cursor-pointer transition hover:bg-slate-800/40 ${
                    selectedExecId === exec.execution_id ? 'bg-indigo-950/30' : ''
                  }`}
                >
                  <td className="px-4 py-2.5 font-mono text-xs text-indigo-300">
                    {exec.execution_id.slice(0, 28)}...
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={exec.status} />
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-300">
                    {exec.attempt} / {exec.max_retries + 1}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-400">
                    {exec.worker_id || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-300">
                    {exec.duration_ms !== null ? `${exec.duration_ms} ms` : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-400">
                    {exec.started_at ? new Date(exec.started_at).toLocaleString() : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {(exec.status === 'running' || exec.status === 'queued') && (
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          await cancelExecution(exec.execution_id);
                          load();
                        }}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-0.5 text-xs text-rose-300 hover:bg-rose-950/60"
                      >
                        <Ban className="h-3 w-3" />
                        Cancel
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedExec && (
        <>
          {selectedExec.error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-200">
              <span className="font-semibold">Error: </span>
              {selectedExec.error}
            </div>
          )}
          <LogViewer executionId={selectedExec.execution_id} isLive={Boolean(isLive)} />
        </>
      )}
    </div>
  );
}
