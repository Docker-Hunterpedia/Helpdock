import { fontFallbacks } from '@helpdock/ui/resolve';
import 'reflect-metadata';
import { WEBHOOK_EVENTS } from '@helpdock/schemas';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, it, vi } from 'vitest';
import { ROUTE_DECLARATION, type RouteDeclaration } from '../auth/route-declaration.js';
import { ApiDocsController, renderDocsPage } from './api-docs.controller.js';
import { API_OPERATIONS, API_V1_VERSION, buildOpenApiDocument } from './openapi.js';
import { V1ArticlesController } from './v1-articles.controller.js';
import { V1ContactsController } from './v1-contacts.controller.js';
import { V1TicketsController } from './v1-tickets.controller.js';
import { V1WebhooksController } from './v1-webhooks.controller.js';

// A release number nothing else in the page could spell, to find where it leaks.
vi.mock('../observability/build-info.js', () => ({ buildInfo: () => ({ version: '9.8.7' }) }));

const CONTROLLERS = [
  V1TicketsController,
  V1ContactsController,
  V1ArticlesController,
  V1WebhooksController,
];

/** Every route the v1 controllers declare, as `METHOD /path` with OpenAPI braces, and its scope. */
const declaredRoutes = (): Map<string, string> => {
  const routes = new Map<string, string>();
  for (const controller of CONTROLLERS) {
    const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
    const prototype = controller.prototype as unknown as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      const path = Reflect.getMetadata(PATH_METADATA, handler as object) as string | undefined;
      if (name === 'constructor' || path === undefined) {
        continue;
      }
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler as object)];
      const declaration = Reflect.getMetadata(ROUTE_DECLARATION, handler as object) as
        | RouteDeclaration
        | undefined;
      const full = `/${[base, path].filter((part) => part !== '/' && part !== '').join('/')}`;
      routes.set(
        `${String(method)} ${full.replace(/:(\w+)/g, '{$1}')}`,
        declaration?.kind === 'permission' ? declaration.permission : 'none',
      );
    }
  }
  return routes;
};

describe('the OpenAPI document', () => {
  const document = buildOpenApiDocument();

  it('describes every /api/v1 route, with the scope the route requires, and nothing else', () => {
    const documented = new Map(
      API_OPERATIONS.map((operation) => [
        `${operation.method.toUpperCase()} ${operation.path}`,
        operation.scope,
      ]),
    );

    expect(documented).toEqual(declaredRoutes());
  });

  it('is OpenAPI 3.1 over JSON Schema 2020-12, with the bearer scheme', () => {
    expect(document.openapi).toBe('3.1.0');
    expect(document.jsonSchemaDialect).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(document.components.securitySchemes.apiKey).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('names nothing of the customer portal but the channel value (M21-09)', () => {
    const properties: string[] = [];
    const portalValues: string[] = [];
    const walk = (node: unknown, key: string): void => {
      if (typeof node === 'string' && /portal/i.test(node)) {
        portalValues.push(`${key}=${node}`);
      }
      if (typeof node !== 'object' || node === null) {
        return;
      }
      for (const [name, child] of Object.entries(node)) {
        if (key === 'properties') {
          properties.push(name);
        }
        walk(child, Array.isArray(node) ? key : name);
      }
    };
    walk(document, '');

    expect(properties).toContain('channel');
    expect(
      properties.filter((name) =>
        /portal|session|sign_?in|token|account_?role|private/i.test(name),
      ),
    ).toEqual([]);
    expect([...new Set(portalValues)]).toEqual(['enum=portal']);
  });

  it('generates bodies, parameters and answers from the route schemas', () => {
    const create = document.paths['/api/v1/tickets']?.post as {
      requestBody: { content: { 'application/json': { schema: { properties: object } } } };
      parameters: { name: string; in: string }[];
      responses: Record<string, unknown>;
    };

    expect(Object.keys(create.requestBody.content['application/json'].schema.properties)).toContain(
      'bodyHtml',
    );
    expect(create.parameters).toContainEqual(
      expect.objectContaining({ name: 'Idempotency-Key', in: 'header' }),
    );
    expect(Object.keys(create.responses)).toEqual(
      expect.arrayContaining(['201', '401', '403', '410', '429']),
    );

    const read = document.paths['/api/v1/tickets/{ticketId}']?.get as {
      parameters: { name: string; in: string; required: boolean }[];
    };
    expect(read.parameters).toContainEqual(
      expect.objectContaining({ name: 'ticketId', in: 'path', required: true }),
    );
  });
});

describe('renderDocsPage', () => {
  it('lists every operation, escaped, with a link to the JSON', () => {
    const page = renderDocsPage(buildOpenApiDocument());

    expect(page).toContain('href="/api/docs/openapi.json"');
    expect(page).toContain('/api/v1/tickets/{ticketId}');
    expect(page).not.toContain('<script');
    expect(page).toContain(`font-family:${fontFallbacks.sans}`);
    expect(page).toContain(`font-family:${fontFallbacks.mono}`);
    expect(page.match(/<tr><td>/g)).toHaveLength(API_OPERATIONS.length);
  });
});

describe('the public API docs and the release (ASVS 14.3.3)', () => {
  it('show the version of the API contract, not the release of this install', () => {
    const docs = new ApiDocsController();
    const published = JSON.stringify(docs.document()) + docs.page();

    expect(docs.document().info.version).toBe(API_V1_VERSION);
    expect(docs.page()).toContain(`<small>${API_V1_VERSION}</small>`);
    expect(published).not.toContain('9.8.7');
  });
});

describe('M14-07 public sort contract', () => {
  it('publishes slaDue and its fixed urgency direction', () => {
    const operation = buildOpenApiDocument().paths['/api/v1/tickets']?.get as {
      parameters: { name: string; schema: { enum?: string[]; description?: string } }[];
    };
    const sort = operation.parameters.find((parameter) => parameter.name === 'sort');
    expect(sort?.schema.enum).toContain('slaDue');
    expect(sort?.schema.description).toContain('direction does not reverse SLA urgency');
  });
});

describe('M14-16 fieldFilter', () => {
  const operation = () =>
    buildOpenApiDocument().paths['/api/v1/tickets']?.get as {
      parameters: {
        name: string;
        schema?: unknown;
        content?: Record<string, { schema: { oneOf?: { properties: Record<string, unknown> }[] } }>;
        description?: string;
      }[];
    };

  it('is a JSON-encoded parameter, so a generated client does not form-encode it', () => {
    const parameter = operation().parameters.find((candidate) => candidate.name === 'fieldFilter');

    // `content`, not `schema`: OpenAPI serialises `schema` by form/explode rules.
    expect(parameter?.schema).toBeUndefined();
    expect(Object.keys(parameter?.content ?? {})).toEqual(['application/json']);
    expect(parameter?.description).toContain('Repeat the parameter');
  });

  it('describes one filter, with the seven operators the api answers', () => {
    const parameter = operation().parameters.find((candidate) => candidate.name === 'fieldFilter');
    const variants = parameter?.content?.['application/json']?.schema.oneOf ?? [];
    const ops = variants.map(
      (variant) => (variant.properties.op as { const?: string } | undefined)?.const,
    );

    expect(ops.sort()).toEqual(
      ['after', 'any_of', 'before', 'between', 'contains', 'is', 'not_set'].sort(),
    );
  });

  it('leaves the other query parameters as plain schemas', () => {
    const sort = operation().parameters.find((candidate) => candidate.name === 'sort');

    expect(sort?.schema).toBeDefined();
    expect(sort?.content).toBeUndefined();
  });
});

it('documents every subscribed webhook payload and the notes opt-in', () => {
  const document = buildOpenApiDocument();
  expect(Object.keys(document.webhooks).sort()).toEqual([...WEBHOOK_EVENTS].sort());
  expect(document.webhooks['message.created']?.post.requestBody.required).toBe(true);
  expect(JSON.stringify(document.webhooks['message.created'])).toContain('includeInternalNotes');
  expect(JSON.stringify(document.paths['/api/v1/webhooks'])).toContain('includeInternalNotes');
});
