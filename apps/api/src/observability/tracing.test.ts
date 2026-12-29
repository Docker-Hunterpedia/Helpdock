import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { SpanKind } from '@opentelemetry/api';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { describe, expect, it } from 'vitest';
import { HTTP_REDACTION, REDACTED_QUERY_PARAMS, resolveTracing } from './tracing.js';

describe('resolveTracing', () => {
  it('is off when no OTLP endpoint is configured', () => {
    expect(resolveTracing({})).toMatchObject({ enabled: false, endpoint: undefined });
  });

  it('is off when the endpoint is set to nothing, which is how a compose file clears it', () => {
    expect(resolveTracing({ OTEL_EXPORTER_OTLP_ENDPOINT: '   ' }).enabled).toBe(false);
  });

  it('is on when the standard endpoint variable is set', () => {
    expect(resolveTracing({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' })).toMatchObject({
      enabled: true,
      endpoint: 'http://collector:4318',
    });
  });

  it('prefers the traces-specific endpoint, as the OTLP spec says to', () => {
    expect(
      resolveTracing({
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://traces:4318/v1/traces',
      }).endpoint,
    ).toBe('http://traces:4318/v1/traces');
  });

  it('names the two roles apart, so one image is two services in a trace view', () => {
    expect(resolveTracing({ APP_ROLE: 'api' }).serviceName).toBe('helpdock-api');
    expect(resolveTracing({ APP_ROLE: 'worker' }).serviceName).toBe('helpdock-worker');
  });

  it('lets the standard override win', () => {
    expect(
      resolveTracing({ APP_ROLE: 'worker', OTEL_SERVICE_NAME: 'support-desk' }).serviceName,
    ).toBe('support-desk');
  });
});

describe('what a span keeps out of an address', () => {
  it('is the approval state and everything the library redacts by default', () => {
    const { DEFAULT_QUERY_STRINGS_TO_REDACT } = createRequire(import.meta.url)(
      '@opentelemetry/instrumentation-http/build/src/internal-types.js',
    ) as { DEFAULT_QUERY_STRINGS_TO_REDACT: string[] };

    expect(REDACTED_QUERY_PARAMS).toEqual([...DEFAULT_QUERY_STRINGS_TO_REDACT, 'state']);
  });
});

describe('the span of an outgoing look-up', () => {
  it('records no email, phone, id or search term from the address', async () => {
    const require = createRequire(import.meta.url);
    const { tracing } =
      require('@opentelemetry/sdk-node') as typeof import('@opentelemetry/sdk-node');
    const exporter = new tracing.InMemorySpanExporter();
    const provider = new tracing.BasicTracerProvider({
      spanProcessors: [new tracing.SimpleSpanProcessor(exporter)],
    });
    const instrumentation = new HttpInstrumentation(HTTP_REDACTION);
    instrumentation.setTracerProvider(provider);
    instrumentation.enable();
    // Required after enabling: the instrumentation patches what is loaded from here on.
    const http = require('node:http') as typeof import('node:http');
    const server = http.createServer((_request, response) => response.end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const query = new URLSearchParams({
      email: 'sara@example.com',
      search: 'sara@example.com',
      search_term: '2041',
      customer: '7',
      customer_id: '7',
      customer_phone: '+966501234567',
      keyword: '+966501234567',
      per_page: '20',
    });

    await new Promise<void>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: `/orders?${query}` }, (response) => {
          response.resume().on('end', resolve);
        })
        .on('error', reject);
    });
    server.close();
    instrumentation.disable();

    const client = exporter.getFinishedSpans().filter((span) => span.kind === SpanKind.CLIENT);
    const written = JSON.stringify(client.map((span) => span.attributes));
    expect(client).toHaveLength(1);
    expect(written).toContain('per_page=20');
    expect(written).not.toMatch(/sara|966501234567|2041|customer_id=7/);
  });
});
