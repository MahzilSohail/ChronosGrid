import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { trace, context, propagation, SpanStatusCode, Tracer } from '@opentelemetry/api';
import { env } from './env.js';

let sdk: NodeSDK | null = null;

/**
 * Initializes OpenTelemetry SDK for distributed tracing across scheduler -> queue -> worker.
 * Exports to OTLP endpoint if OTEL_EXPORTER_OTLP_ENDPOINT is configured, while still
 * generating valid W3C traceparent headers for end-to-end correlation.
 */
export function initOtel(serviceName = env.OTEL_SERVICE_NAME): void {
  if (sdk) return;

  const traceExporter = env.OTEL_EXPORTER_OTLP_ENDPOINT
    ? new OTLPTraceExporter({ url: env.OTEL_EXPORTER_OTLP_ENDPOINT })
    : undefined;

  sdk = new NodeSDK({
    resource: new Resource({
      [ATTR_SERVICE_NAME]: serviceName,
    }),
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

export function getTracer(name = 'job-scheduler'): Tracer {
  return trace.getTracer(name);
}

/**
 * Serializes current OpenTelemetry trace context into a carrier object
 * so it can be embedded in Redis queue messages and restored by workers.
 */
export function injectTraceContext(): Record<string, string> {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier;
}

export { SpanStatusCode };
