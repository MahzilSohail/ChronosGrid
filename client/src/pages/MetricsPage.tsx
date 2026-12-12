import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchMetricsSummary, MetricsSummaryResponse } from '../services/metricsService';
import { AlertBanner } from '../components/AlertBanner';

export function MetricsPage() {
  const [data, setData] = useState<MetricsSummaryResponse | null>(null);

  useEffect(() => {
    const load = () => {
      fetchMetricsSummary().then(setData).catch(() => {});
    };
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  if (!data) {
    return <div className="text-slate-400">Loading live metrics...</div>;
  }

  const chartData = data.timeSeries.map((pt) => ({
    time: new Date(pt.bucket).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    completed: pt.completed,
    failed: pt.failed,
    avgDurationMs: pt.avgDurationMs,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Live Observability Metrics</h1>
        <p className="text-sm text-slate-400">
          Real-time execution throughput, latency, failure rates, and queue depth.
        </p>
      </div>

      <AlertBanner active={data.alert.active} message={data.alert.message} />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="text-xs font-medium text-slate-400">Success Rate</div>
          <div className="mt-2 text-3xl font-bold text-emerald-400">
            {(data.summary.successRate * 100).toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.summary.completed} completed / {data.summary.total} total
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="text-xs font-medium text-slate-400">Average Latency</div>
          <div className="mt-2 text-3xl font-bold text-sky-400">
            {data.summary.avgDurationMs} ms
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.summary.running} running right now
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="text-xs font-medium text-slate-400">Failures & DLQ</div>
          <div className="mt-2 text-3xl font-bold text-rose-400">{data.summary.failed}</div>
          <div className="mt-1 text-xs text-slate-500">
            {data.summary.deadLetter} in dead-letter queue
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="text-xs font-medium text-slate-400">Queue Depth</div>
          <div className="mt-2 text-3xl font-bold text-indigo-400">{data.queueDepth.total}</div>
          <div className="mt-1 text-xs text-slate-500">
            {data.queueDepth.ready} ready · {data.queueDepth.delayed} retry-delayed
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-4 text-sm font-semibold text-white">
            Completed vs Failed Executions (24h)
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="time" stroke="#64748b" fontSize={12} />
                <YAxis stroke="#64748b" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    color: '#f8fafc',
                  }}
                />
                <Bar dataKey="completed" name="Completed" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="failed" name="Failed" fill="#f43f5e" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-4 text-sm font-semibold text-white">
            Average Execution Duration (ms)
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="time" stroke="#64748b" fontSize={12} />
                <YAxis stroke="#64748b" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    color: '#f8fafc',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="avgDurationMs"
                  name="Avg Duration (ms)"
                  stroke="#38bdf8"
                  fill="#0284c7"
                  fillOpacity={0.25}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
