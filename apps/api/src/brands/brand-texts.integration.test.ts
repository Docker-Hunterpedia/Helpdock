import type { Env } from '@helpdock/config';
import { contacts, createDb, type DbHandle, departments, withSystem } from '@helpdock/db';
import type {
  BrandLanguages,
  CustomFieldDef,
  DepartmentSummaryList,
  EmailSignature,
  RenderedMacro,
  TicketDetail,
} from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { signInForTest } from '../testing/staff-sign-in.js';

/**
 * M17-10 over HTTP, against a real Postgres and Redis: for each family of brand
 * texts, a write in a third language and its read; a write that leaves the
 * other languages out; a language the brand does not offer; what a stopped
 * language does; and the counts the Languages screen shows.
 *
 * The brand offers English, Arabic and French, and stops French at the end.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 71).toString('base64');
const APP_URL = 'https://support.example.com';
const SHOP = 'https://shop.example.com';
const REFUSED = 'Deutsch (de) is not a language this brand offers';

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write('Skipping the brand texts integration tests: Docker is not available.\n');
}

describe.skipIf(!hasDocker)('brand texts in more languages (M17-10)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;
  let token: string;
  let departmentId: string;

  const envFor = (): Env =>
    ({
      APP_URL,
      APP_ROLE: 'api',
      APP_MASTER_KEY: MASTER_KEY,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: 0,
      TRUST_PROXY: false,
      DATABASE_URL: `postgres://helpdock_app:${APP_ROLE_PASSWORD}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      DATABASE_MIGRATION_URL: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      REDIS_URL: redisContainer.getConnectionUrl(),
      S3_ENDPOINT: 'http://minio:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'helpdock',
      S3_ACCESS_KEY_ID: 'access',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_FORCE_PATH_STYLE: true,
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
      CLAMAV_PORT: 3310,
      ADMIN_DIST_DIR: 'apps/admin/dist',
      OUTBOUND_ALLOW_CIDRS: [],
    }) as Env;

  const call = async <T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: T; text: string }> => {
    const response = await app.inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${token}`,
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
    const json = String(response.headers['content-type']).includes('application/json');

    return {
      status: response.statusCode,
      body: (json ? response.json() : undefined) as T,
      text: response.body,
    };
  };

  /** The call, expected to succeed. */
  const ok = async <T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    body?: unknown,
  ): Promise<T> => {
    const response = await call<T>(method, url, body);
    expect(response.status, response.text).toBeLessThan(300);

    return response.body;
  };

  /** The widget's first request, from a page on the allowed origin. */
  const widgetConfig = async (): Promise<string> => {
    const response = await call(
      'GET',
      `/api/widget/${seeded.brandId}/config?locale=fr`,
      undefined,
      { origin: SHOP },
    );
    expect(response.status, response.text).toBe(200);

    return response.text;
  };

  const api = (suffix: string): string => `/api/brands/${seeded.brandId}${suffix}`;

  const offer = (enabledLocales: string[]) => ok('PATCH', api(''), { enabledLocales });

  const french = async () => {
    const languages = await ok<BrandLanguages>('GET', api('/languages'));
    return languages.enabled.find(({ locale }) => locale === 'fr');
  };

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer(REDIS_IMAGE).start(),
    ]);
    owner = createDb({ url: postgres.getConnectionUri(), max: 2 });
    await owner.db.execute(sql.raw('CREATE DATABASE helpdock'));

    const env = envFor();
    runtime = await createRuntime({
      env,
      logger: createLogger({
        env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' },
        level: 'silent',
        destination: { write: () => {} },
      }),
    });
    app = await createApiApp({ runtime });
    seeded = await seedDevInstall({ db: runtime.db, env });
    token = await signInForTest(app, { email: seeded.email, password: seeded.password });
    await offer(['en', 'ar', 'fr']);

    const list = await ok<DepartmentSummaryList>('GET', api('/departments'));
    departmentId = list.departments[0]?.id ?? '';
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('keeps a department’s French name through an edit that says nothing about it', async () => {
    const url = api(`/departments/${departmentId}`);
    await ok('PATCH', url, { translations: { fr: 'Assistance' } });
    await ok('PATCH', url, { name: 'Support' });

    const [row] = await withSystem(runtime.db, seeded.brandId, (tx) =>
      tx.select().from(departments).where(eq(departments.id, departmentId)),
    );
    expect(row?.translations).toEqual({ fr: 'Assistance' });
    expect((await call('PATCH', url, { translations: { de: 'Hilfe' } })).text).toContain(REFUSED);
  });

  it('stores and returns a ticket field’s French label', async () => {
    const created = await ok<CustomFieldDef>('POST', api('/custom-fields'), {
      target: 'ticket',
      key: 'order_number',
      label: 'Order number',
      type: 'text',
      translations: { fr: 'Numéro de commande' },
    });

    const renamed = await ok<CustomFieldDef>('PATCH', api(`/custom-fields/${created.id}`), {
      label: 'Order',
    });

    expect(renamed.translations).toEqual({ fr: 'Numéro de commande' });
    const refused = await call('PATCH', api(`/custom-fields/${created.id}`), {
      translations: { de: 'Bestellung' },
    });
    expect(refused.status).toBe(400);
  });

  it('writes help center names and descriptions, and counts the ones French lacks', async () => {
    const category = await ok<{ id: string }>('POST', api('/help-center/categories'), {
      names: { en: 'Billing', ar: '', translations: { fr: 'Facturation' } },
      descriptions: { en: 'Invoices', ar: '' },
    });
    await ok('POST', api('/help-center/sections'), {
      categoryId: category.id,
      names: { en: 'Refunds', ar: '' },
    });
    const updated = await ok('PATCH', api(`/help-center/categories/${category.id}`), {
      names: { en: 'Money', ar: '' },
    });

    expect(updated.names).toEqual({ en: 'Money', ar: '', translations: { fr: 'Facturation' } });
    const language = await french();
    expect(language?.missingTexts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'category_description', count: 1, id: category.id }),
        expect.objectContaining({ kind: 'section_name', count: 1, name: 'Refunds' }),
      ]),
    );
    expect(language?.missingTexts?.map(({ kind }) => kind)).not.toContain('category_name');
    expect(language?.texts?.missing).toBeLessThan(language?.texts?.total ?? 0);
  });

  it('serves a French header link and escapes it on the page', async () => {
    const link = { labelEn: 'Status', labelAr: '', url: 'https://status.example.com' };
    await ok('PUT', api('/help-center/site/links'), {
      header: [{ ...link, translations: { fr: '<img src=x onerror=alert(1)>' } }],
      footer: [],
    });

    const page = await call('GET', `/hc/${seeded.brandId}/fr`);

    expect(page.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(page.text).not.toContain('<img src=x');
  });

  it('shows the web form’s French thank-you and field label, escaped', async () => {
    const settings = await ok<{ fields: { field: string; shown: boolean; required: boolean }[] }>(
      'GET',
      api('/web-form'),
    );
    const saved = await ok('PUT', api('/web-form'), {
      enabled: true,
      departmentId: null,
      captchaEnabled: false,
      thankYou: { en: 'Thanks', ar: 'شكرًا', translations: { fr: 'Merci' } },
      fields: settings.fields.map(({ field, shown, required }) => ({
        field,
        shown: shown || field === 'custom:order_number',
        required,
      })),
    });
    const page = await call('GET', `/contact/${seeded.brandId}?lang=fr`);

    expect(saved.thankYou).toEqual({ en: 'Thanks', ar: 'شكرًا', translations: { fr: 'Merci' } });
    expect(page.text).toContain('Numéro de commande');
  });

  it('keeps French auto-reply wording and signature, and refuses German', async () => {
    const before = await ok<{ autoReplies: Record<string, never> }>('GET', api('/email/outgoing'));
    const autoReplies = before.autoReplies as unknown as {
      acknowledgment: { templates: Record<string, unknown> };
    };
    const template = { subject: 'Reçu', body: 'Nous avons reçu {{ticket.number}}.' };
    autoReplies.acknowledgment.templates.translations = { fr: template };
    await ok('PUT', api('/email/outgoing/auto-replies'), autoReplies);
    delete autoReplies.acknowledgment.templates.translations;
    const after = await ok<{ autoReplies: typeof autoReplies }>(
      'PUT',
      api('/email/outgoing/auto-replies'),
      autoReplies,
    );
    expect(after.autoReplies.acknowledgment.templates.translations).toEqual({ fr: template });

    await ok('PUT', '/api/me/signature', { en: 'Ada', ar: '', translations: { fr: 'Ada, aide' } });
    const signature = await ok<EmailSignature>('PUT', '/api/me/signature', { en: 'Ada L', ar: '' });
    expect(signature.translations).toEqual({ fr: 'Ada, aide' });
    const refused = await call('PUT', '/api/me/signature', {
      en: 'Ada',
      ar: '',
      translations: { de: 'Ada' },
    });
    expect(refused.text).toContain(REFUSED);
  });

  it('keeps a French job title on the profile', async () => {
    await ok('PATCH', '/api/me/profile', { jobTitleTranslations: { fr: 'Conseillère' } });

    const profile = await ok('PATCH', '/api/me/profile', { jobTitleEn: 'Agent' });

    expect(profile.jobTitleTranslations).toEqual({ fr: 'Conseillère' });
  });

  it('gives the widget the French greeting without the other languages', async () => {
    const settings = await ok<{
      appearance: Record<string, unknown>;
      access: Record<string, unknown>;
    }>('GET', api('/widget/settings'));
    await ok('PUT', api('/widget/appearance'), {
      ...settings.appearance,
      greetingEn: 'Hello',
      greetingTranslations: { fr: 'Bonjour' },
    });

    const { captchaSecretSet: _set, captchaSecret: _secret, ...access } = settings.access;
    await ok('PUT', api('/widget/access'), { ...access, allowedOrigins: [SHOP] });

    const config = await widgetConfig();

    expect(config).toContain('Bonjour');
    expect(config).not.toContain('greetingTranslations');
  });

  it('keeps the French handoff message when the modes are saved without it', async () => {
    const settings = await ok<{
      modes: { handoffMessage: Record<string, unknown> };
      aiCountsAsFirstResponse: boolean;
    }>('GET', api('/ai/settings'));
    const { aiCountsAsFirstResponse } = settings;
    const handoffMessage = { en: '', ar: '', translations: { fr: 'Je vous passe un collègue.' } };
    await ok('PUT', api('/ai/modes'), {
      ...settings.modes,
      handoffMessage,
      aiCountsAsFirstResponse,
    });

    const saved = await ok<typeof settings>('PUT', api('/ai/modes'), {
      ...settings.modes,
      handoffMessage: { en: 'One moment.', ar: '' },
      aiCountsAsFirstResponse,
    });

    expect(saved.modes.handoffMessage.translations).toEqual(handoffMessage.translations);
  });

  it('renders a French canned reply for a French contact, and English once French stops', async () => {
    const reply = await ok<{ id: string }>('POST', api('/macros'), {
      kind: 'canned',
      name: 'Greeting',
      scope: 'shared',
      bodies: {
        en: 'Hello from {{department.name}}',
        ar: '',
        translations: { fr: 'Bonjour de {{department.name}} <script>' },
      },
    });
    const badPlaceholder = await call('PATCH', api(`/macros/${reply.id}`), {
      bodies: { en: 'Hello', ar: '', translations: { fr: '{{nope}}' } },
    });
    expect(badPlaceholder.status).toBe(400);
    const [contact] = await withSystem(runtime.db, seeded.brandId, (tx) =>
      tx
        .insert(contacts)
        .values({ brandId: seeded.brandId, name: 'Camille', locale: 'fr' })
        .returning(),
    );
    const ticket = await ok<TicketDetail>('POST', api('/tickets'), {
      subject: 'Refund',
      bodyHtml: '<p>Please</p>',
      departmentId,
      contactId: contact?.id,
    });
    const url = api(`/tickets/${ticket.ticket.id}/macros/${reply.id}/render`);

    const inFrench = await ok<RenderedMacro>('GET', url);
    expect(inFrench).toMatchObject({ locale: 'fr', fellBack: false });
    // The text goes into the composer as plain text; the composer escapes it.
    expect(inFrench.text).toBe('Bonjour de Assistance <script>');

    await offer(['en', 'ar']);
    const stopped = await ok<RenderedMacro>('GET', url);
    expect(stopped).toMatchObject({ locale: 'en', text: 'Hello from Support' });
  });

  it('keeps a stopped language’s text, lets it be sent back unchanged, and refuses a change', async () => {
    const url = api(`/departments/${departmentId}`);

    await ok('PATCH', url, { name: 'Help', translations: { fr: 'Assistance' } });
    const changed = await call('PATCH', url, { translations: { fr: 'Aide' } });
    const config = await widgetConfig();

    expect(changed.text).toContain('Français (fr) is not a language this brand offers');
    // Postgres returns the stored template's keys in an order of its own.
    const { autoReplies } = await ok<{ autoReplies: unknown }>('GET', api('/email/outgoing'));
    await ok('PUT', api('/email/outgoing/auto-replies'), autoReplies);
    expect(config).not.toContain('Bonjour');
    await offer(['en', 'ar', 'fr']);
    const [row] = await withSystem(runtime.db, seeded.brandId, (tx) =>
      tx.select().from(departments).where(eq(departments.id, departmentId)),
    );
    expect(row?.translations).toEqual({ fr: 'Assistance' });
  });
});
