import { FormEvent, useState } from 'react';
import { X } from 'lucide-react';
import { createJob } from '../services/jobService';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function JobFormModal({ open, onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [type, setType] = useState<'cron' | 'interval' | 'one_off'>('interval');
  const [schedule, setSchedule] = useState('30s');
  const [timezone, setTimezone] = useState('UTC');
  const [kind, setKind] = useState<'http' | 'compute' | 'fail_test'>('compute');
  const [url, setUrl] = useState('https://httpbin.org/post');
  const [method, setMethod] = useState('POST');
  const [payloadJson, setPayloadJson] = useState('{"steps": 3, "stepDelayMs": 150}');
  const [timeoutMs, setTimeoutMs] = useState(30000);
  const [maxRetries, setMaxRetries] = useState(3);
  const [concurrencyLimit, setConcurrencyLimit] = useState(5);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleTypeChange = (nextType: 'cron' | 'interval' | 'one_off') => {
    setType(nextType);
    if (nextType === 'cron') setSchedule('*/5 * * * *');
    if (nextType === 'interval') setSchedule('30s');
    if (nextType === 'one_off') {
      const soon = new Date(Date.now() + 60_000).toISOString();
      setSchedule(soon);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      let parsedPayload: Record<string, unknown> = {};
      if (kind === 'http') {
        parsedPayload = {
          kind: 'http',
          url,
          method,
          body: payloadJson ? JSON.parse(payloadJson) : {},
        };
      } else if (kind === 'fail_test') {
        parsedPayload = { kind: 'fail_test', delayMs: 200, errorMessage: 'Simulated worker failure' };
      } else {
        parsedPayload = { kind: 'compute', ...(payloadJson ? JSON.parse(payloadJson) : {}) };
      }

      await createJob({
        name,
        type,
        schedule,
        timezone,
        payload: parsedPayload,
        timeoutMs,
        maxRetries,
        concurrencyLimit,
      });

      onCreated();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 className="text-lg font-semibold text-white">Create Scheduled Job</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Job Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Nightly Billing Sync"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Schedule Type</label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as 'cron' | 'interval' | 'one_off')}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="interval">Interval</option>
                <option value="cron">Cron</option>
                <option value="one_off">One-off</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                {type === 'cron' ? 'Cron Expression' : type === 'interval' ? 'Interval (e.g. 30s, 5m)' : 'ISO Timestamp'}
              </label>
              <input
                required
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Timezone</label>
              <input
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="UTC"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Timeout (ms)</label>
              <input
                type="number"
                min={100}
                max={3600000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Max Retries</label>
              <input
                type="number"
                min={0}
                max={20}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Concurrency Limit</label>
              <input
                type="number"
                min={1}
                max={100}
                value={concurrencyLimit}
                onChange={(e) => setConcurrencyLimit(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Workload Kind</label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as 'http' | 'compute' | 'fail_test')}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="compute">Compute / Batch Task</option>
              <option value="http">HTTP Webhook</option>
              <option value="fail_test">Failure & DLQ Test</option>
            </select>
          </div>

          {kind === 'http' && (
            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Method</label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option>POST</option>
                  <option>GET</option>
                  <option>PUT</option>
                </select>
              </div>
              <div className="col-span-3">
                <label className="mb-1 block text-xs font-medium text-slate-300">Target URL</label>
                <input
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                />
              </div>
            </div>
          )}

          {kind !== 'fail_test' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Payload (JSON)
              </label>
              <textarea
                rows={3}
                value={payloadJson}
                onChange={(e) => setPayloadJson(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Job'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
