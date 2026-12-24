import type { Env } from '@helpdock/config';
import {
  auditLog,
  brands,
  contactIdentities,
  contacts,
  createDb,
  type DbHandle,
  departments,
  userBrandRoles,
  users,
  withSystem,
} from '@helpdock/db';
import type {
  Account,
  AccountDetail,
  AccountList,
  ContactDetail,
  ContactExport,
  ContactList,
  ContactTimeline,
} from '@helpdock/schemas';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { and, eq, sql } from 'drizzle-orm';
import { generate } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../auth/password.js';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { createLogger } from '../logging/logger.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { forgetUsedTotpSteps, signInForTest } from '../testing/staff-sign-in.js';
import { findOrCreateContactByIdentity } from './identity.js';

/**
 * M1-04 over HTTP, against a real Postgres and a real Redis.
 *
 * The unit suites prove the normalisers and the views decide correctly. This
 * proves the things that are only true of rows: that an identifier is unique
 * inside a brand and free in the brand next door, that a verified match joins
 * an existing contact while an unverified one starts a new one and leaves a
 * suggestion, that an erasure keeps the row and writes an audit line with no
 * value in it, and that brand A cannot reach brand B's people by any route.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';

const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 17).toString('base64');
const APP_URL = 'https://support.example.com';

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write(
    'Skipping the contacts integration tests: Docker is not available. Start Docker and re-run `pnpm test:integration`.\n',
  );
}

describe.skipIf(!hasDocker)('contacts and accounts', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;
  let token: string;
  /** A second brand with the same administrator, for the cross-brand cases. */
  let otherBrandId: string;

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

  const request = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {},
  ) =>
    app.inject({
      method,
      url,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  const auth = (): Record<string, string> => ({ authorization: `Bearer ${token}` });

  const base = (brandId = seeded.brandId): string => `/api/brands/${brandId}/contacts`;
  const accountsBase = (brandId = seeded.brandId): string => `/api/brands/${brandId}/accounts`;

  const createContact = async (
    body: Record<string, unknown>,
    brandId = seeded.brandId,
  ): Promise<ContactDetail> => {
    const response = await request('POST', base(brandId), { body, headers: auth() });
    expect(response.statusCode).toBe(201);

    return response.json() as ContactDetail;
  };

  const listContacts = async (query = '', brandId = seeded.brandId): Promise<ContactList> => {
    const response = await request('GET', `${base(brandId)}${query}`, { headers: auth() });
    expect(response.statusCode).toBe(200);

    return response.json() as ContactList;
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
    seeded = await seedDevInstall({ db: runtime.db, env, withTotp: true });

    const [other] = await runtime.db
      .insert(brands)
      .values({ name: 'Helpdock Second', prefix: 'HDC' })
      .returning({ id: brands.id });
    otherBrandId = other?.id ?? '';
    await withSystem(runtime.db, otherBrandId, async (tx) => {
      await tx
        .insert(userBrandRoles)
        .values({ userId: seeded.userId, brandId: otherBrandId, role: 'admin' });
    });

    const first = await request('POST', '/api/auth/sign-in', {
      body: { email: seeded.email, password: seeded.password },
    });
    await forgetUsedTotpSteps(runtime.redis);
    const second = await request('POST', '/api/auth/totp', {
      body: {
        challengeId: (first.json() as { challengeId: string }).challengeId,
        code: await generate({ secret: seeded.totpSecret ?? '', period: 30 }),
        trustDevice: false,
      },
    });
    token = (second.json() as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  // ------------------------------------------------------------------

  describe('creating and reading', () => {
    it('creates a contact with a normalised identifier', async () => {
      const created = await createContact({
        name: 'Mona Khalil',
        identities: [{ kind: 'email', value: '  Mona@Example.COM ' }],
      });

      expect(created.identities).toHaveLength(1);
      expect(created.identities[0]).toMatchObject({
        kind: 'email',
        value: 'mona@example.com',
        // Nothing an agent types is proof (DOMAIN-RULES §4).
        verified: false,
      });
      expect(created.primaryIdentity?.value).toBe('mona@example.com');
    });

    it('refuses an identifier another contact in the brand already holds', async () => {
      await createContact({
        name: 'First',
        identities: [{ kind: 'email', value: 'taken@example.com' }],
      });

      const response = await request('POST', base(), {
        body: {
          name: 'Second',
          identities: [{ kind: 'email', value: 'TAKEN@example.com' }],
        },
        headers: auth(),
      });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: { contact: { reason: 'identity-taken' } },
      });
    });

    it('lets the brand next door hold the very same address', async () => {
      const here = await createContact({
        name: 'Same address here',
        identities: [{ kind: 'email', value: 'shared@example.com' }],
      });
      const there = await createContact(
        {
          name: 'Same address there',
          identities: [{ kind: 'email', value: 'shared@example.com' }],
        },
        otherBrandId,
      );

      expect(here.id).not.toBe(there.id);
      expect(there.identities[0]?.value).toBe('shared@example.com');
    });

    it('refuses a value that is not an identifier of that kind, and says how', async () => {
      const response = await request('POST', base(), {
        body: { name: 'Wrong', identities: [{ kind: 'email', value: 'not-an-address' }] },
        headers: auth(),
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { contact: { reason: 'identity-invalid', problem: 'invalid-email' } },
      });
    });

    it('refuses a national phone number while the brand names no calling code', async () => {
      const response = await request('POST', base(), {
        body: { name: 'Caller', identities: [{ kind: 'phone', value: '030 1234567' }] },
        headers: auth(),
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { contact: { problem: 'phone-not-international' } },
      });
    });

    it('searches across names and identifiers alike', async () => {
      await createContact({
        name: 'Searchable Person',
        identities: [{ kind: 'email', value: 'findme@example.com' }],
      });

      await expect(listContacts('?search=Searchable')).resolves.toMatchObject({ total: 1 });
      await expect(listContacts('?search=findme@')).resolves.toMatchObject({ total: 1 });
    });

    it('finds a contact by their customer id', async () => {
      await createContact({ name: 'Customer Id Person', externalId: 'CRM-778812' });

      await expect(listContacts('?search=CRM-7788')).resolves.toMatchObject({ total: 1 });
    });

    it('leaves out anonymised contacts when asked for the ones a merge accepts', async () => {
      const kept = await createContact({ name: 'Mergeable Candidate' });
      const erased = await createContact({ name: 'Mergeable Candidate erased' });
      await request('POST', `${base()}/${erased.id}/anonymise`, { headers: auth() });

      const all = await listContacts('?search=Mergeable Candidate');
      const mergeable = await listContacts('?search=Mergeable Candidate&mergeable=true');

      expect(all.contacts.map((contact) => contact.id)).toContain(kept.id);
      expect(mergeable.contacts.map((contact) => contact.id)).toEqual([kept.id]);
      expect(mergeable.total).toBe(1);
    });

    it('never finds the brand next door, whatever it is asked', async () => {
      await createContact(
        { name: 'Only Over There', identities: [{ kind: 'email', value: 'there@example.com' }] },
        otherBrandId,
      );

      await expect(listContacts('?search=Only Over There')).resolves.toMatchObject({ total: 0 });
      await expect(listContacts('?search=there@example.com')).resolves.toMatchObject({ total: 0 });
    });

    it('reports no tickets and hides none until M1-02 fills the providers', async () => {
      const contact = await createContact({ name: 'No tickets yet' });
      const response = await request('GET', `${base()}/${contact.id}/timeline`, {
        headers: auth(),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json() as ContactTimeline).toMatchObject({
        items: [],
        visibleCount: 0,
        hiddenCount: 0,
      });
      expect(contact.stats).toMatchObject({ openTickets: 0, csat: null });
    });

    it('pages with a cursor rather than an offset', async () => {
      const first = await listContacts('?limit=2');

      expect(first.contacts).toHaveLength(2);
      expect(first.nextCursor).not.toBeNull();

      const second = await listContacts(`?limit=2&cursor=${first.nextCursor ?? ''}`);
      const ids = new Set([...first.contacts, ...second.contacts].map((row) => row.id));

      expect(ids.size).toBe(first.contacts.length + second.contacts.length);
    });
  });

  describe('the identity seam', () => {
    it('matches an existing contact when both sides of the match are verified', async () => {
      const first = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'verified-match@example.com',
          source: 'email.inbound',
        }),
      );

      const second = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'Verified-Match@example.com',
          source: 'email.inbound',
        }),
      );

      expect(second.created).toBe(false);
      expect(second.contact.id).toBe(first.contact.id);
      expect(second.identity?.verified).toBe(true);
    });

    it('starts a new contact for an unverified identifier somebody else holds', async () => {
      const existing = await createContact({
        name: 'The Original',
        identities: [{ kind: 'email', value: 'contested@example.com' }],
      });

      const result = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'contested@example.com',
          source: 'widget.form',
          // Typed into a pre-chat form: a hint, not proof (DOMAIN-RULES §4.4).
        }),
      );

      expect(result.created).toBe(true);
      expect(result.contact.id).not.toBe(existing.id);
      expect(result.duplicateOf).toBe(existing.id);
      // The value stays with the contact that already had it.
      expect(result.identity).toBeNull();

      const detail = await request('GET', `${base()}/${result.contact.id}`, { headers: auth() });
      expect((detail.json() as ContactDetail).duplicates).toMatchObject([
        { reason: 'email', other: { id: existing.id } },
      ]);
    });

    it('suggests a pair once, however many times it is seen', async () => {
      const existing = await createContact({
        name: 'Seen Twice',
        identities: [{ kind: 'email', value: 'twice@example.com' }],
      });

      const first = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'twice@example.com',
          source: 'widget.form',
        }),
      );
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'twice@example.com',
          source: 'widget.form',
        }),
      );

      const detail = await request('GET', `${base()}/${first.contact.id}`, { headers: auth() });
      expect((detail.json() as ContactDetail).duplicates).toHaveLength(1);
      expect(existing.id).not.toBe(first.contact.id);
    });

    it('dismisses a suggestion, and does not raise it again', async () => {
      await createContact({
        name: 'Dismissible',
        identities: [{ kind: 'email', value: 'dismiss@example.com' }],
      });
      const newcomer = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'dismiss@example.com',
          source: 'widget.form',
        }),
      );

      const before = await request('GET', `${base()}/${newcomer.contact.id}`, { headers: auth() });
      const suggestionId = (before.json() as ContactDetail).duplicates[0]?.id ?? '';

      const dismissed = await request(
        'POST',
        `${base()}/${newcomer.contact.id}/duplicates/${suggestionId}/dismiss`,
        { headers: auth() },
      );

      expect(dismissed.statusCode).toBe(201);
      expect((dismissed.json() as ContactDetail).duplicates).toEqual([]);

      await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'dismiss@example.com',
          source: 'widget.form',
        }),
      );

      const after = await request('GET', `${base()}/${newcomer.contact.id}`, { headers: auth() });
      expect((after.json() as ContactDetail).duplicates).toEqual([]);
    });

    it('creates a contact for an identifier nobody holds', async () => {
      const result = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'telegram',
          value: '884413201',
          source: 'telegram.bot',
        }),
      );

      expect(result.created).toBe(true);
      expect(result.identity).toMatchObject({ verified: true, kind: 'telegram' });
      // With no name to go on, the identifier is the name.
      expect(result.contact.name).toBe('884413201');
    });
  });

  describe('identifiers on an existing contact', () => {
    it('adds one and refuses to steal it from somebody else', async () => {
      const owner = await createContact({
        name: 'Holder',
        identities: [{ kind: 'email', value: 'holder@example.com' }],
      });
      const other = await createContact({ name: 'Other', identities: [] });

      const added = await request('POST', `${base()}/${other.id}/identities`, {
        body: { kind: 'phone', value: '+49 30 1234 567' },
        headers: auth(),
      });
      expect(added.statusCode).toBe(201);
      expect((added.json() as ContactDetail).identities[0]?.value).toBe('+49301234567');

      const stolen = await request('POST', `${base()}/${other.id}/identities`, {
        body: { kind: 'email', value: 'holder@example.com' },
        headers: auth(),
      });
      expect(stolen.statusCode).toBe(409);
      expect(owner.identities).toHaveLength(1);
    });

    it('keeps a contact from losing its last identifier', async () => {
      const contact = await createContact({
        name: 'One Identifier',
        identities: [{ kind: 'email', value: 'only@example.com' }],
      });
      const identityId = contact.identities[0]?.id ?? '';

      const response = await request('DELETE', `${base()}/${contact.id}/identities/${identityId}`, {
        headers: auth(),
      });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { contact: { reason: 'last-identity' } } });
    });

    it('removes one when another remains', async () => {
      const contact = await createContact({
        name: 'Two Identifiers',
        identities: [
          { kind: 'email', value: 'two-a@example.com' },
          { kind: 'phone', value: '+4930111222333' },
        ],
      });
      const identityId = contact.identities[0]?.id ?? '';

      const response = await request('DELETE', `${base()}/${contact.id}/identities/${identityId}`, {
        headers: auth(),
      });

      expect(response.statusCode).toBe(200);
      expect((response.json() as ContactDetail).identities).toHaveLength(1);
    });
  });

  describe('notes and accounts', () => {
    it('adds a note with its author', async () => {
      const contact = await createContact({ name: 'Noted' });
      const response = await request('POST', `${base()}/${contact.id}/notes`, {
        body: { bodyText: 'Prefers Arabic.' },
        headers: auth(),
      });

      expect(response.statusCode).toBe(201);
      expect((response.json() as ContactDetail).notes[0]).toMatchObject({
        bodyText: 'Prefers Arabic.',
        authorId: seeded.userId,
      });
    });

    it('files a contact under an account and refuses a domain twice', async () => {
      const created = await request('POST', accountsBase(), {
        body: { name: 'Acme GmbH', domain: 'Acme.Example' },
        headers: auth(),
      });
      expect(created.statusCode).toBe(201);
      const account = created.json() as Account;
      expect(account.domain).toBe('acme.example');

      const twice = await request('POST', accountsBase(), {
        body: { name: 'Acme two', domain: 'acme.example' },
        headers: auth(),
      });
      expect(twice.statusCode).toBe(409);

      const contact = await createContact({ name: 'Acme person', accountId: account.id });
      expect(contact.account).toMatchObject({ id: account.id, name: 'Acme GmbH' });
    });

    it('lists accounts with how many people each holds, and searches them', async () => {
      const created = await request('POST', accountsBase(), {
        body: { name: 'Nordwind AG', domain: 'nordwind.example' },
        headers: auth(),
      });
      const account = created.json() as Account;
      await createContact({ name: 'Nordwind person', accountId: account.id });

      const listed = await request('GET', `${accountsBase()}?search=Nordwind`, {
        headers: auth(),
      });
      expect(listed.statusCode).toBe(200);
      expect((listed.json() as AccountList).accounts).toMatchObject([
        { id: account.id, contactCount: 1 },
      ]);

      const detail = await request('GET', `${accountsBase()}/${account.id}`, { headers: auth() });
      expect(detail.statusCode).toBe(200);
      expect((detail.json() as AccountDetail).contacts).toMatchObject([
        { name: 'Nordwind person' },
      ]);
    });

    it('renames an account and keeps its domain free for itself', async () => {
      const created = await request('POST', accountsBase(), {
        body: { name: 'Renamed Ltd', domain: 'renamed.example' },
        headers: auth(),
      });
      const account = created.json() as Account;

      const updated = await request('PATCH', `${accountsBase()}/${account.id}`, {
        body: { name: 'Renamed GmbH', domain: 'renamed.example' },
        headers: auth(),
      });

      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ name: 'Renamed GmbH', domain: 'renamed.example' });
    });

    it('answers 404 for an account of another brand', async () => {
      const created = await request('POST', accountsBase(otherBrandId), {
        body: { name: 'Hidden Ltd' },
        headers: auth(),
      });
      const hidden = created.json() as Account;

      const response = await request('GET', `${accountsBase()}/${hidden.id}`, { headers: auth() });

      expect(response.statusCode).toBe(404);
    });

    it('refuses an account from another brand as if it did not exist', async () => {
      const created = await request('POST', accountsBase(otherBrandId), {
        body: { name: 'Elsewhere Ltd' },
        headers: auth(),
      });
      const elsewhere = created.json() as Account;

      const response = await request('POST', base(), {
        body: { name: 'Confused', accountId: elsewhere.id },
        headers: auth(),
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('export (ASVS 8.3.2)', () => {
    it('hands an Admin the contact, their tickets and the conversation, without notes', async () => {
      const contact = await createContact({
        name: 'Export Me',
        identities: [{ kind: 'email', value: 'export-me@example.com' }],
      });
      const [department] = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.select({ id: departments.id }).from(departments).limit(1),
      );
      const ticket = await request('POST', `/api/brands/${seeded.brandId}/tickets`, {
        body: {
          subject: 'Where is my parcel?',
          bodyHtml: '<p>It has been a week.</p>',
          contactId: contact.id,
          departmentId: department?.id,
        },
        headers: auth(),
      });
      expect(ticket.statusCode).toBe(201);
      const ticketId = (ticket.json() as { ticket: { id: string } }).ticket.id;
      await request('POST', `/api/brands/${seeded.brandId}/tickets/${ticketId}/messages`, {
        body: { kind: 'note', bodyHtml: '<p>Staff only: a difficult one.</p>' },
        headers: auth(),
      });

      const response = await request('GET', `${base()}/${contact.id}/export`, { headers: auth() });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-disposition']).toBe(
        'attachment; filename="contact-export.json"',
      );
      const exported = response.json() as ContactExport;
      expect(exported.contact).toMatchObject({
        id: contact.id,
        name: 'Export Me',
        identities: [expect.objectContaining({ value: 'export-me@example.com' })],
      });
      expect(exported.tickets).toEqual([
        expect.objectContaining({ id: ticketId, subject: 'Where is my parcel?' }),
      ]);
      expect(JSON.stringify(exported)).toContain('It has been a week.');
      expect(JSON.stringify(exported)).not.toContain('Staff only');

      const audited = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.action, 'contact.exported'), eq(auditLog.targetId, contact.id))),
      );
      expect(audited).toHaveLength(1);
      expect(JSON.stringify(audited[0]?.meta)).not.toContain('export-me@example.com');
    });

    it('answers 404 for a contact of another brand', async () => {
      const response = await request('GET', `${base()}/${crypto.randomUUID()}/export`, {
        headers: auth(),
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('erasure (DOMAIN-RULES §11)', () => {
    it('erases multiple imported addresses of the same kind without a uniqueness collision', async () => {
      const contact = await createContact({
        name: 'Multiple addresses',
        identities: [
          { kind: 'email', value: 'first-import-address@example.com' },
          { kind: 'email', value: 'second-import-address@example.com' },
        ],
      });
      const response = await request('POST', `${base()}/${contact.id}/anonymise`, {
        headers: auth(),
      });
      expect(response.statusCode).toBe(201);
      const erased = response.json() as ContactDetail;
      expect(erased.identities).toHaveLength(2);
      expect(new Set(erased.identities.map((identity) => identity.value)).size).toBe(2);
      expect(
        erased.identities.every(
          (identity) => identity.value.startsWith('erased:') && !identity.verified,
        ),
      ).toBe(true);
    });

    it('keeps the row, hashes the identifiers, and audits without a value', async () => {
      const contact = await createContact({
        name: 'To Be Erased',
        externalId: 'CUST-777',
        identities: [
          { kind: 'email', value: 'erase-me@example.com' },
          { kind: 'phone', value: '+4930999888777' },
        ],
      });
      await request('POST', `${base()}/${contact.id}/notes`, {
        body: { bodyText: 'Something personal.' },
        headers: auth(),
      });

      const response = await request('POST', `${base()}/${contact.id}/anonymise`, {
        headers: auth(),
      });
      expect(response.statusCode).toBe(201);

      const erased = response.json() as ContactDetail;
      expect(erased.anonymised).toBe(true);
      expect(erased.name).toBe('Erased contact');
      expect(erased.externalId).toBeNull();
      expect(erased.notes).toEqual([]);
      for (const identity of erased.identities) {
        expect(identity.value).toMatch(/^erased:/);
        expect(identity.verified).toBe(false);
      }

      // The row is still there, which is what keeps every ticket pointing at it
      // resolvable.
      const rows = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.select().from(contacts).where(eq(contacts.id, contact.id)),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.anonymisedAt).not.toBeNull();

      const stored = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.select().from(contactIdentities).where(eq(contactIdentities.contactId, contact.id)),
      );
      for (const identity of stored) {
        // The whole stored value is a kind and a hex digest. Looking for a few
        // digits of the phone number inside it failed whenever the digest
        // happened to contain them.
        expect(identity.value).toMatch(/^erased:(email|phone):[0-9a-f]+$/);
        expect(identity.value).not.toContain('4930999888777');
      }

      const [audit] = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.targetId, contact.id), eq(auditLog.action, 'contact.anonymised'))),
      );
      expect(audit?.meta).toMatchObject({ identityCount: 2, noteCount: 1 });
      expect(JSON.stringify(audit?.meta)).not.toContain('erase-me@example.com');
      expect(JSON.stringify(audit?.meta)).not.toContain('CUST-777');
    });

    it('closes the duplicate suggestions that pointed at the erased contact', async () => {
      await createContact({
        name: 'Erased with a twin',
        identities: [{ kind: 'email', value: 'twin@example.com' }],
      });
      const newcomer = await withSystem(runtime.db, seeded.brandId, (tx) =>
        findOrCreateContactByIdentity(tx, seeded.brandId, {
          kind: 'email',
          value: 'twin@example.com',
          source: 'widget.form',
        }),
      );

      const before = await request('GET', `${base()}/${newcomer.contact.id}`, { headers: auth() });
      expect((before.json() as ContactDetail).duplicates).toHaveLength(1);

      await request('POST', `${base()}/${newcomer.contact.id}/anonymise`, { headers: auth() });

      // Read from the *other* side: an erased contact must stop being offered
      // as somebody's possible duplicate.
      const other = (before.json() as ContactDetail).duplicates[0]?.other.id ?? '';
      const after = await request('GET', `${base()}/${other}`, { headers: auth() });

      expect((after.json() as ContactDetail).duplicates).toEqual([]);
    });

    it('refuses to change an erased contact afterwards', async () => {
      const contact = await createContact({
        name: 'Erased then edited',
        identities: [{ kind: 'email', value: 'erased-then@example.com' }],
      });
      await request('POST', `${base()}/${contact.id}/anonymise`, { headers: auth() });

      const response = await request('PATCH', `${base()}/${contact.id}`, {
        body: { name: 'Back again' },
        headers: auth(),
      });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { contact: { reason: 'anonymised' } } });
    });

    it('refuses erasure to a role that is not Admin in this brand', async () => {
      const contact = await createContact({ name: 'Agent cannot erase' });

      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(userBrandRoles)
          .set({ role: 'agent', departmentIds: [] })
          .where(eq(userBrandRoles.userId, seeded.userId)),
      );

      // The role is read from the access token's claims, so a fresh sign-in is
      // what makes the new role take effect.
      const first = await request('POST', '/api/auth/sign-in', {
        body: { email: seeded.email, password: seeded.password },
      });
      await forgetUsedTotpSteps(runtime.redis);
      const second = await request('POST', '/api/auth/totp', {
        body: {
          challengeId: (first.json() as { challengeId: string }).challengeId,
          code: await generate({ secret: seeded.totpSecret ?? '', period: 30 }),
          trustDevice: false,
        },
      });
      const agentToken = (second.json() as { accessToken: string }).accessToken;

      const response = await request('POST', `${base()}/${contact.id}/anonymise`, {
        headers: { authorization: `Bearer ${agentToken}` },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({
        error: { contact: { reason: 'anonymise-forbidden' } },
      });

      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .update(userBrandRoles)
          .set({ role: 'admin', departmentIds: null })
          .where(eq(userBrandRoles.userId, seeded.userId)),
      );
    });
  });

  describe('tenancy', () => {
    it('answers 404 for a contact of another brand, not 403', async () => {
      const there = await createContact({ name: 'Over there' }, otherBrandId);

      // Asked for under *this* brand: row-level security makes it invisible,
      // so the answer is "no such contact" and nothing leaks that it exists.
      const response = await request('GET', `${base()}/${there.id}`, { headers: auth() });

      expect(response.statusCode).toBe(404);
    });

    it('writes every mutation to the audit log of the brand it happened in', async () => {
      const contact = await createContact({ name: 'Audited' });
      await request('PATCH', `${base()}/${contact.id}`, {
        body: { name: 'Audited twice' },
        headers: auth(),
      });

      const actions = await withSystem(runtime.db, seeded.brandId, async (tx) => {
        const rows = await tx
          .select({ action: auditLog.action })
          .from(auditLog)
          .where(eq(auditLog.targetId, contact.id))
          .orderBy(auditLog.createdAt);

        return rows.map((row) => row.action);
      });

      expect(actions).toEqual(['contact.created', 'contact.updated']);
    });
  });

  // ------------------------------------------------------------------

  describe('contact fields on create and in search (M23)', () => {
    let agentToken: string;

    const addField = async (body: Record<string, unknown>, brandId = seeded.brandId) => {
      const response = await request('POST', `/api/brands/${brandId}/custom-fields`, {
        body: { target: 'contact', ...body },
        headers: auth(),
      });
      expect(response.statusCode).toBe(201);
    };

    const create = (body: Record<string, unknown>, as = token) =>
      request('POST', base(), { body, headers: { authorization: `Bearer ${as}` } });

    /** Each contact the search finds, with what it says matched. */
    const search = async (term: string, as = token, brandId = seeded.brandId) => {
      const response = await request('GET', `${base(brandId)}?search=${encodeURIComponent(term)}`, {
        headers: { authorization: `Bearer ${as}` },
      });
      expect(response.statusCode).toBe(200);

      return (response.json() as ContactList).contacts.map((contact) => ({
        name: contact.name,
        matched: contact.matchedField,
      }));
    };

    beforeAll(async () => {
      await addField({ key: 'pilgrim', label: 'Pilgrim number', type: 'text', required: true });
      await addField({
        key: 'center',
        label: 'Center',
        type: 'select',
        options: ['Tent City', 'Arafat'],
        optionCodes: { 'Tent City': 'MN-7' },
      });
      await addField({ key: 'nationality', label: 'Nationality', type: 'country' });
      await addField({
        key: 'passport',
        label: 'Passport',
        type: 'text',
        required: true,
        agentVisible: false,
      });

      const email = 'fields-agent@helpdock.test';
      const password = 'an agent password';
      const [department] = await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx
          .insert(departments)
          .values({ brandId: seeded.brandId, name: 'Field agents' })
          .returning({ id: departments.id }),
      );
      const [agent] = await runtime.db
        .insert(users)
        .values({
          email,
          name: 'Sam',
          status: 'active',
          passwordHash: await new PasswordHasher(Buffer.alloc(32, 17)).hash(password),
        })
        .returning({ id: users.id });
      await withSystem(runtime.db, seeded.brandId, (tx) =>
        tx.insert(userBrandRoles).values({
          userId: agent?.id ?? '',
          brandId: seeded.brandId,
          role: 'agent',
          departmentIds: [department?.id ?? ''],
        }),
      );
      agentToken = await signInForTest(app, { email, password });

      const created = await create({
        name: 'Huda Nasser',
        custom: {
          pilgrim: 'PL-55% 1423',
          center: 'Tent City',
          nationality: 'eg',
          passport: 'SECRET-99',
        },
      });
      expect(created.statusCode).toBe(201);
      expect((created.json() as ContactDetail).custom).toMatchObject({ nationality: 'EG' });
    });

    it.each([
      ['an unknown key', { pilgrim: 'x', passport: 'y', nothing: 'z' }],
      ['a required field left out', { passport: 'y' }],
      ['a hidden required field an Admin left out', { pilgrim: 'x' }],
      ['a country that is not a code', { pilgrim: 'x', passport: 'y', nationality: 'Egypt' }],
    ])('refuses %s', async (_name, custom) => {
      expect((await create({ name: 'Refused', custom })).statusCode).toBe(400);
    });

    it('does not ask an Agent for a hidden required field, and asks for the others', async () => {
      const taken = await create({ name: 'By an agent', custom: { pilgrim: 'A-1' } }, agentToken);
      const refused = await create({ name: 'By an agent', custom: {} }, agentToken);

      expect([taken.statusCode, refused.statusCode]).toEqual([201, 400]);
    });

    it('asks for nothing when no custom values are sent', async () => {
      expect((await create({ name: 'No values' })).statusCode).toBe(201);
    });

    it.each([
      ['text', 'pl-55', 'pilgrim', 'PL-55% 1423'],
      ['option text', 'tent', 'center', 'Tent City'],
      ['option code', 'mn-7', 'center', 'Tent City'],
      ['country name', 'egypt', 'nationality', 'EG'],
      ['Arabic country name', 'مصر', 'nationality', 'EG'],
      ['country code', 'EG', 'nationality', 'EG'],
      ['a percent sign, literally', '5%', 'pilgrim', 'PL-55% 1423'],
    ])('finds a contact by %s', async (_name, term, key, value) => {
      expect(await search(term, agentToken)).toEqual([
        { name: 'Huda Nasser', matched: { key, value } },
      ]);
    });

    it('says nothing matched a field when the name already shows why', async () => {
      expect(await search('huda', agentToken)).toEqual([{ name: 'Huda Nasser', matched: null }]);
    });

    it.each(['%', '_'])('treats %s as text, not as a wildcard', async (wildcard) => {
      expect(await search(`Huda${wildcard}`)).toEqual([]);
      expect(await search(`PL${wildcard}55`)).toEqual([]);
    });

    it('finds a hidden value for an Admin and never for an Agent', async () => {
      expect(await search('secret-99')).toEqual([
        { name: 'Huda Nasser', matched: { key: 'passport', value: 'SECRET-99' } },
      ]);
      expect(await search('secret-99', agentToken)).toEqual([]);
    });

    it('never finds the values of another brand', async () => {
      await addField({ key: 'pilgrim', label: 'Pilgrim number', type: 'text' }, otherBrandId);

      expect(await search('pl-55', token, otherBrandId)).toEqual([]);
    });
  });
});
