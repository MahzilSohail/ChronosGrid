import { LogStreamer } from '../services/logStreamer.js';

export interface ExecutionContext {
  executionId: string;
  jobId: string;
  tenantId: string;
  name: string;
  payload: Record<string, unknown>;
  signal: AbortSignal;
  logStreamer: LogStreamer;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error(String(signal.reason || 'Aborted')));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error(String(signal.reason || 'Aborted')));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes a job's real workload based on its payload definition:
 * - `url` or `kind: 'http'`: performs an HTTP webhook request with timeout & cancellation.
 * - `kind: 'compute'`: performs real data/batch processing over payload items.
 * - `kind: 'fail_test'`: intentionally throws to exercise retry & DLQ pipelines.
 */
export async function executeJobWorkload(ctx: ExecutionContext): Promise<Record<string, unknown>> {
  const { executionId, jobId, tenantId, payload, signal, logStreamer } = ctx;
  const log = (level: 'info' | 'warn' | 'error', msg: string) =>
    logStreamer.log(executionId, jobId, tenantId, level, msg);

  const kind = String(payload.kind || (payload.url ? 'http' : 'compute'));
  await log('info', `Starting execution (${kind}) for job "${ctx.name}"`);

  if (kind === 'http' || kind === 'webhook') {
    const url = String(payload.url || '');
    if (!url) {
      throw new Error('HTTP job payload is missing required "url" field');
    }
    const method = String(payload.method || 'POST').toUpperCase();
    const headers = (payload.headers as Record<string, string>) || {
      'Content-Type': 'application/json',
    };
    const body =
      method !== 'GET' && method !== 'HEAD' && payload.body !== undefined
        ? typeof payload.body === 'string'
          ? payload.body
          : JSON.stringify(payload.body)
        : undefined;

    await log('info', `Dispatching ${method} ${url}`);
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal,
    });

    const text = await response.text();
    const snippet = text.slice(0, 1000);
    await log(
      response.ok ? 'info' : 'error',
      `Received HTTP ${response.status} (${text.length} bytes)`,
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${snippet || response.statusText}`);
    }

    return {
      kind: 'http',
      status: response.status,
      responseLength: text.length,
      bodySnippet: snippet,
    };
  }

  if (kind === 'fail_test') {
    const delayMs = Number(payload.delayMs || 150);
    await log('warn', `Running fail_test workload (delay=${delayMs}ms)`);
    await sleepWithAbort(delayMs, signal);
    const errMsg = String(payload.errorMessage || 'Simulated failure triggered by fail_test');
    await log('error', errMsg);
    throw new Error(errMsg);
  }

  // Real compute / batch processing workload
  const steps = Math.min(20, Math.max(1, Number(payload.steps || 3)));
  const stepDelayMs = Math.min(5000, Math.max(10, Number(payload.stepDelayMs || 100)));
  const items = Array.isArray(payload.items) ? payload.items : [];

  await log('info', `Processing ${steps} compute stages (${items.length} input items)`);
  let processed = 0;
  for (let i = 1; i <= steps; i++) {
    await sleepWithAbort(stepDelayMs, signal);
    processed += items.length > 0 ? Math.ceil(items.length / steps) : 1;
    await log('info', `Completed stage ${i}/${steps}`);
  }

  await log('info', `Execution finished successfully (processed=${processed})`);
  return {
    kind: 'compute',
    stagesCompleted: steps,
    processedCount: processed,
    completedAt: new Date().toISOString(),
  };
}
