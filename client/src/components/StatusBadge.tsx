const STYLES: Record<string, string> = {
  active: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  completed: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  running: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  queued: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
  paused: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  disabled: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  cancelled: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  failed: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  timed_out: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  dead_letter: 'bg-red-500/20 text-red-300 border-red-500/40',
  suspended: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STYLES[status] || 'bg-slate-700/40 text-slate-300 border-slate-600';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}
    >
      {status === 'running' && (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
      )}
      {status.replace('_', ' ')}
    </span>
  );
}
