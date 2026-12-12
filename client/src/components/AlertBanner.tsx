import { AlertTriangle } from 'lucide-react';

export function AlertBanner({
  active,
  message,
}: {
  active: boolean;
  message: string | null;
}) {
  if (!active || !message) return null;

  return (
    <div className="flex items-center gap-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200">
      <AlertTriangle className="h-5 w-5 shrink-0 text-rose-400" />
      <div>
        <span className="font-semibold text-rose-300">Alert Triggered: </span>
        {message}
      </div>
    </div>
  );
}
