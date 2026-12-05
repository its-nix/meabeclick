import { context, metrics, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { ExportResultCode, W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { envDetector } from '@opentelemetry/resources';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';

let instruments: ReturnType<typeof createInstruments> | undefined;
const instrumentationName = 'meabeclick';

class ApplicationTraceExporter extends OTLPTraceExporter {
  override export(...[spans, callback]: Parameters<OTLPTraceExporter['export']>) {
    // Framework spans can contain raw paths and query strings.
    const applicationSpans = spans.filter(span => span.instrumentationScope.name === instrumentationName);
    if (applicationSpans.length) super.export(applicationSpans, callback);
    else callback({ code: ExportResultCode.SUCCESS });
  }
}

function createInstruments() {
  const meter = metrics.getMeter(instrumentationName);
  return {
    duration: meter.createHistogram('meabeclick.operation.duration', { unit: 'ms' }),
    errors: meter.createCounter('meabeclick.operation.errors'),
  };
}

const methods = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']);

export function startTelemetry() {
  if (instruments || !process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return;
  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME || 'meabeclick',
    resourceDetectors: [envDetector],
    textMapPropagator: new W3CTraceContextPropagator(),
    traceExporter: new ApplicationTraceExporter(),
    metricReaders: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
  });
  sdk.start();
  instruments = createInstruments();
  // Adapter-node emits this after its HTTP server has drained.
  process.once('sveltekit:shutdown', () => {
    void sdk.shutdown().catch(() => console.error('[telemetry] export shutdown failed'));
  });
  return sdk;
}

export function observeRequest(
  route: string | null,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  if (!instruments) return run();
  const { duration, errors } = instruments;
  const method = methods.has(request.method) ? request.method : '_OTHER';
  const attributes = { 'http.route': route ?? 'unmatched', 'http.request.method': method };
  const parent = propagation.extract(context.active(), {
    traceparent: request.headers.get('traceparent') ?? undefined,
  });
  return trace.getTracer(instrumentationName).startActiveSpan(`${method} ${attributes['http.route']}`, {
    kind: SpanKind.SERVER, attributes,
  }, parent, async span => {
    const start = performance.now();
    let status = 500;
    try {
      const response = await run();
      status = response.status;
      return response;
    } finally {
      const result = { ...attributes, 'http.response.status_code': status };
      span.setAttribute('http.response.status_code', status);
      duration.record(performance.now() - start, result);
      if (status >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        errors.add(1, result);
      }
      span.end();
    }
  });
}

export function observeOperation<T>(
  operation: 'agent.execute' | 'lesson.prepare' | 'lesson.publish' | 'lesson.register' | 'feedback.collect' | 'student-memory.sync',
  run: () => Promise<T>,
  succeeded: (value: T) => boolean = () => true,
): Promise<T> {
  if (!instruments) return run();
  const { duration, errors } = instruments;
  const attributes = { 'meabeclick.operation': operation };
  return trace.getTracer(instrumentationName).startActiveSpan(operation, { attributes }, async span => {
    const start = performance.now();
    let ok = false;
    try {
      const value = await run();
      ok = succeeded(value);
      return value;
    } finally {
      const result = { ...attributes, 'meabeclick.outcome': ok ? 'ok' : 'failed' };
      duration.record(performance.now() - start, result);
      if (!ok) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        errors.add(1, result);
      }
      span.end();
    }
  });
}
