import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import {
  ApiKeyItem,
  createApiKey,
  fetchApiKeys,
  revokeApiKey,
} from '../services/authService';
import { fetchTenantUsage, TenantUsageResponse } from '../services/metricsService';
import { StatusBadge } from '../components/StatusBadge';

export function TenantsApiKeysPage() {
  const [usage, setUsage] = useState<TenantUsageResponse | null>(null);
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [u, k] = await Promise.all([fetchTenantUsage(), fetchApiKeys()]);
    setUsage(u);
    setKeys(k);
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    const res = await createApiKey(newKeyName.trim());
    setCreatedRawKey(res.apiKey.rawKey);
    setNewKeyName('');
    load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Tenant Usage & API Keys</h1>
        <p className="text-sm text-slate-400">
          Monitor workspace concurrency quotas and manage programmatic API keys.
        </p>
      </div>

      {usage && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400">Workspace</span>
              <StatusBadge status={usage.tenant.status} />
            </div>
            <div className="mt-2 text-lg font-semibold text-white">{usage.tenant.name}</div>
            <div className="mt-1 text-xs text-slate-500">
              Rate limit: {usage.tenant.rate_limit_per_min} req/min
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="text-xs text-slate-400">Concurrency Quota Usage</div>
            <div className="mt-2 text-2xl font-bold text-indigo-400">
              {usage.activeConcurrency} / {usage.tenant.max_concurrency}
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-indigo-500"
                style={{
                  width: `${Math.min(
                    100,
                    (usage.activeConcurrency / Math.max(1, usage.tenant.max_concurrency)) * 100,
                  )}%`,
                }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="text-xs text-slate-400">24h Executions</div>
            <div className="mt-2 text-2xl font-bold text-white">
              {usage.executions.completed24h + usage.executions.failed24h}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              <span className="text-emerald-400">{usage.executions.completed24h} ok</span> ·{' '}
              <span className="text-rose-400">{usage.executions.failed24h} failed</span>
            </div>
          </div>
        </div>
      )}

      {/* Create API Key */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <KeyRound className="h-4 w-4 text-indigo-400" />
          Programmatic API Keys
        </h2>

        <form onSubmit={handleCreate} className="mb-4 flex gap-3">
          <input
            required
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Key label (e.g. CI/CD Pipeline)"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" />
            Generate Key
          </button>
        </form>

        {createdRawKey && (
          <div className="mb-4 flex items-center justify-between rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200">
            <div>
              <div className="font-semibold text-emerald-300">
                Copy your API key now — it will not be shown again:
              </div>
              <code className="mt-1 block font-mono text-sm text-white">{createdRawKey}</code>
            </div>
            <button
              onClick={() => navigator.clipboard.writeText(createdRawKey)}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/40 px-2.5 py-1 text-emerald-300 hover:bg-emerald-900/40"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </button>
          </div>
        )}

        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
            <tr>
              <th className="py-2">Name</th>
              <th className="py-2">Prefix</th>
              <th className="py-2">Rate Limit</th>
              <th className="py-2">Status</th>
              <th className="py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {keys.map((k) => (
              <tr key={k.id}>
                <td className="py-2.5 font-medium text-white">{k.name}</td>
                <td className="py-2.5 font-mono text-xs text-slate-400">{k.key_prefix}...</td>
                <td className="py-2.5 text-xs text-slate-300">{k.rate_limit_per_min}/min</td>
                <td className="py-2.5">
                  <StatusBadge status={k.revoked_at ? 'disabled' : 'active'} />
                </td>
                <td className="py-2.5 text-right">
                  {!k.revoked_at && (
                    <button
                      onClick={async () => {
                        await revokeApiKey(k.id);
                        load();
                      }}
                      className="rounded border border-slate-700 p-1 text-rose-400 hover:bg-slate-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
