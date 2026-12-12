import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { context, propagation, trace, SpanStatusCode, Tracer } from '@opentelemetry/api';
import { env } from './env.js';

let sdk: NodeSDK | null = null;

export function initOtel(): void {
  if (sdk) return;
  const traceExporter = env.OTEL_EXPORTER_OTLP_ENDPOINT
    ? new OTLPTraceExporter({ url: env.OTEL_EXPORTER_OTLP_ENDPOINT })
    : undefined;

  sdk = new NodeSDK({
    resource: new Resource({ [ATTR_SERVICE_NAME]: env.OTEL_SERVICE_NAME }),
    traceExporter,
  });
  sdk.start();
}

export async function shutdownOtel(): Promise<void> {
  if (sdk) {
    await sdk.shutdown();
    sdk = null;
  }
}

export function getTracer(name = 'worker'): Tracer {
  return trace.getTracer(name);
}

export function extractTraceContext(carrier?: Record<string, string>) {
  if (!carrier) return context.active();
  return propagation.extract(context.active(), carrier);
}

export { context, SpanStatusCode };
