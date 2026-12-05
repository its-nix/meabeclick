import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { trace } from '@opentelemetry/api';
import { observeOperation, observeRequest, startTelemetry } from '../../src/lib/server/telemetry.ts';

test('OTLP records errors, metrics and trace context without request or exception details', async () => {
  const received = new Map();
  const collector = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    received.set(request.url, Buffer.concat(chunks));
    response.end();
  });
  collector.listen(0, '127.0.0.1');
  await once(collector, 'listening');
  const inherited = Object.entries(process.env).filter(([key]) => key.startsWith('OTEL_'));
  for (const [key] of inherited) delete process.env[key];
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${collector.address().port}`;
  process.env.OTEL_RESOURCE_ATTRIBUTES = 'deployment.environment.name=synthetic';
  const sdk = startTelemetry();
  const traceId = '12345678901234567890123456789012';
  try {
    const request = new Request('http://local.test/api/portal/private-student?token=private-token', {
      headers: { traceparent: `00-${traceId}-1234567890123456-01`, cookie: 'session=private-cookie' },
    });
    const response = await observeRequest('/api/portal/[code]', request, async () => {
      trace.getTracer('next.js').startSpan('framework-raw-path-private-id').end();
      await assert.rejects(observeOperation('agent.execute', async () => { throw Error('private-prompt'); }));
      return new Response('', { status: 502 });
    });
    assert.equal(response.status, 502);
    await sdk.shutdown();

    const traces = received.get('/v1/traces');
    assert.ok(traces.includes(Buffer.from(traceId, 'hex')), 'incoming W3C trace ID');
    assert.ok(traces.includes('GET /api/portal/[code]'));
    assert.ok(traces.includes('agent.execute'));
    assert.ok(traces.includes('deployment.environment.name'));
    assert.ok(traces.includes('synthetic'));
    const metrics = received.get('/v1/metrics');
    assert.ok(metrics.includes('meabeclick.operation.errors'));
    assert.ok(metrics.includes('meabeclick.operation.duration'));
    for (const payload of [traces, metrics]) {
      for (const secret of ['private-student', 'private-token', 'private-cookie', 'private-prompt', 'framework-raw-path-private-id']) {
        assert.equal(payload.includes(secret), false);
      }
    }
  } finally {
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    delete process.env.OTEL_RESOURCE_ATTRIBUTES;
    for (const [key, value] of inherited) process.env[key] = value;
    await sdk.shutdown();
    collector.close();
  }
});
