import { useEffect, useRef, useState } from 'react';
import { Download, Radio } from 'lucide-react';
import {
  ExecutionLog,
  fetchExecutionLogs,
  getLogExportUrl,
  getLogStreamUrl,
} from '../services/jobService';

export function LogViewer({
  executionId,
  isLive,
}: {
  executionId: string;
  isLive: boolean;
}) {
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [streaming, setStreaming] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetchExecutionLogs(executionId)
      .then((initial) => {
        if (active) setLogs(initial);
      })
      .catch(() => {});

    let es: EventSource | null = null;
    if (isLive) {
      es = new EventSource(getLogStreamUrl(executionId));
      setStreaming(true);
      es.onmessage = (event) => {
        try {
          const entry = JSON.parse(event.data) as ExecutionLog;
          setLogs((prev) => [...prev, entry]);
        } catch {
          // ignore malformed event
        }
      };
      es.onerror = () => {
        setStreaming(false);
      };
    }

    return () => {
      active = false;
      if (es) {
        es.close();
        setStreaming(false);
      }
    };
  }, [executionId, isLive]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length]);

  const levelColor = (level: string) => {
    if (level === 'error') return 'text-rose-400';
    if (level === 'warn') return 'text-amber-400';
    return 'text-emerald-400';
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-white">Execution Logs</span>
          <span className="font-mono text-xs text-slate-400">{executionId}</span>
          {streaming && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-400">
              <Radio className="h-3 w-3 animate-pulse" />
              Live SSE
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <a
            href={getLogExportUrl(executionId, 'csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </a>
          <a
            href={getLogExportUrl(executionId, 'json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </a>
        </div>
      </div>

      <div className="max-h-80 overflow-y-auto bg-slate-950 p-4 font-mono text-xs">
        {logs.length === 0 ? (
          <div className="text-slate-500">No logs recorded yet for this execution.</div>
        ) : (
          logs.map((entry, idx) => (
            <div key={entry.id || idx} className="flex gap-3 py-0.5 leading-relaxed">
              <span className="shrink-0 text-slate-500">
                {new Date(entry.timestamp).toLocaleTimeString()}
              </span>
              <span className={`w-12 shrink-0 uppercase ${levelColor(entry.level)}`}>
                [{entry.level}]
              </span>
              <span className="break-all text-slate-200">{entry.message}</span>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
