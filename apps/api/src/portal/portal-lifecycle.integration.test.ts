import { createKeyring, type Env } from '@helpdock/config';
import {
  accounts,
  brandDomains,
  brands,
  contactIdentities,
  contacts,
  createDb,
  customerSessions,
  customerSignInTokens,
  type DbHandle,
  type DbTransaction,
  departments,
  ticketStatuses,
  tickets,
  uuidv7,
  withSystem,
  withTenant,
} from '@helpdock/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ApiApp, createApiApp, createRuntime, type Runtime } from '../bootstrap.js';
import { attachVerifiedIdentity, removeIdentity } from '../contacts/identity.js';
import { createLogger } from '../logging/logger.js';
import { runBrandRetention } from '../retention/retention.job.js';
import { type SeededInstall, seedDevInstall } from '../seed/dev-seed.js';
import { dockerAvailable } from '../testing/docker-available.js';
import { signInForTest } from '../testing/staff-sign-in.js';
import { DbPortalStore } from './db-portal-store.js';
import { asSystem, insertSession, insertSignInToken, lockPortalSettings } from './portal-store.js';
import { hashToken, newToken } from './session-rules.js';

/**
 * M21-08 against a real Postgres, through the staff routes that make each
 * change: a contact moved between companies loses the manager mark; a session
 * ends with a merge, an erasure, a lost identity, a portal turned off or a
 * deleted brand, and does not come back; the nightly sweep removes what
 * expired. The rows are asserted, not only the answers: a session that is
 * merely refused would live again once the cause was undone.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const REDIS_IMAGE = 'redis:7-alpine';
const APP_ROLE_PASSWORD = 'app-role-password';
const MASTER_KEY = Buffer.alloc(32, 48).toString('base64');
const CONTAINER_STARTUP_MS = 120_000;
const HOST_A = 'help.acme.test';
const HOUR_MS = 3_600_000;

const hasDocker = await dockerAvailable();

if (!hasDocker) {
  process.stderr.write(
    'Skipping the M21-08 lifecycle integration tests: Docker is not available.\n',
  );
}

type Cookies = Record<string, string>;

describe.skipIf(!hasDocker)('the customer portal lifecycle (M21-08)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let runtime: Runtime;
  let app: ApiApp;
  let owner: DbHandle;
  let seeded: SeededInstall;
  let token = '';
  let brandB = '';
  let supportId = '';
  let openStatus = '';
  let prefixA = '';
  let number = 300;

  const envFor = (): Env =>
    ({
      APP_URL: 'https://support.example.com',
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

  const brandA = () => seeded.brandId;

  /** A staff request by the install's admin; fails the test unless it succeeds. */
  const staff = async <T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: unknown,
  ): Promise<T> => {
    const response = await app.inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${token}`,
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });
    expect({ url, status: response.statusCode, ok: response.statusCode < 300 }).toMatchObject({
      ok: true,
    });
    return (response.body === '' ? undefined : response.json()) as T;
  };
  const inBrandA = (path: string) => `/api/brands/${brandA()}${path}`;

  const patchContact = (contactId: string, body: Record<string, unknown>) =>
    staff('PATCH', inBrandA(`/contacts/${contactId}`), body);
  const merge = (survivorId: string, mergedContactId: string) =>
    staff<{ merges: { id: string }[] }>('POST', inBrandA(`/contacts/${survivorId}/merge`), {
      mergedContactId,
    });
  const undoMerge = (survivorId: string, mergeId: string) =>
    staff('POST', inBrandA(`/contacts/${survivorId}/merges/${mergeId}/undo`));
  const savePortal = (values: Record<string, unknown>) =>
    staff('PUT', inBrandA('/portal-settings'), {
      enabled: true,
      newCustomers: false,
      departmentIds: 'all',
      ...values,
    });

  const addAccount = async (visibility: 'own' | 'managers' | 'all'): Promise<string> => {
    const id = uuidv7();
    await withSystem(runtime.db, brandA(), (tx) =>
      tx
        .insert(accounts)
        .values({ id, brandId: brandA(), name: `Co ${id}`, portalVisibility: visibility }),
    );
    return id;
  };

  interface Person {
    readonly id: string;
    readonly email: string;
    readonly identityId: string;
  }

  const addContact = async (
    values: Partial<typeof contacts.$inferInsert> = {},
    brandId = brandA(),
  ): Promise<Person> => {
    const id = uuidv7();
    const identityId = uuidv7();
    const email = `p-${id}@example.com`;
    await withSystem(runtime.db, brandId, async (tx) => {
      await tx.insert(contacts).values({ id, brandId, name: `P ${id}`, ...values });
      await tx.insert(contactIdentities).values({
        id: identityId,
        brandId,
        contactId: id,
        kind: 'email',
        value: email,
        verified: true,
        source: 'test',
      });
    });
    return { id, email, identityId };
  };

  const ticketOf = async (contactId: string): Promise<string> => {
    number += 1;
    await withSystem(runtime.db, brandA(), (tx) =>
      tx.insert(tickets).values({
        brandId: brandA(),
        departmentId: supportId,
        number,
        prefix: prefixA,
        subject: `Subject ${String(number)}`,
        statusId: openStatus,
        channel: 'email',
        contactId,
      }),
    );
    return `${prefixA}-${String(number)}`;
  };

  /** A signed-in browser: a live session row and the cookie that names it. */
  const signIn = async (
    person: Person,
    options: { readonly now?: Date; readonly brandId?: string; readonly identityId?: string } = {},
  ): Promise<Cookies> => {
    const session = newToken();
    const brandId = options.brandId ?? brandA();
    await asSystem(runtime.db, brandId, (tx) =>
      insertSession(tx, {
        brandId,
        contactId: person.id,
        identityId: options.identityId ?? person.identityId,
        tokenHash: hashToken(session),
        host: HOST_A,
        userAgentFamily: null,
        now: options.now ?? new Date(),
      }),
    );
    return { '__Host-hd_cs': session };
  };

  const pendingLink = async (
    email: string,
    contactId: string | null,
    options: { readonly expiresAt?: Date; readonly brandId?: string } = {},
  ): Promise<string> => {
    const link = newToken();
    const brandId = options.brandId ?? brandA();
    await asSystem(runtime.db, brandId, (tx) =>
      insertSignInToken(tx, {
        brandId,
        email,
        contactId,
        tokenHash: hashToken(link),
        expiresAt: options.expiresAt ?? new Date(Date.now() + HOUR_MS / 4),
      }),
    );
    return link;
  };

  const portalStore = () =>
    new DbPortalStore({
      db: runtime.db,
      keyring: createKeyring(envFor()),
      media: undefined as never,
      writes: undefined as never,
    });

  /** The customer presses Continue on the page of a link. */
  const press = (link: string) =>
    portalStore().confirm({
      brandId: brandA(),
      token: link,
      sessionTokenHash: hashToken(newToken()),
      host: HOST_A,
      userAgentFamily: null,
      locale: 'en',
      now: new Date(),
    });

  const sessionsOf = async (person: Person): Promise<number> =>
    (
      await owner.db
        .select({ id: customerSessions.id })
        .from(customerSessions)
        .where(eq(customerSessions.contactId, person.id))
    ).length;

  const linksFor = async (email: string): Promise<number> =>
    (
      await owner.db
        .select({ id: customerSignInTokens.id })
        .from(customerSignInTokens)
        .where(eq(customerSignInTokens.email, email))
    ).length;

  const roleOf = async (contactId: string) =>
    (
      await owner.db
        .select({ role: contacts.accountRole })
        .from(contacts)
        .where(eq(contacts.id, contactId))
    )[0]?.role;

  /** The references a customer sees on their list, or that they are sent to sign in. */
  const listFor = async (cookies: Cookies, scope = 'company'): Promise<string[] | 'sign-in'> => {
    const response = await app.inject({
      method: 'GET',
      url: `/tickets?scope=${scope}`,
      headers: { host: HOST_A },
      remoteAddress: '203.0.113.9',
      cookies,
    });
    if (response.statusCode === 302 || response.statusCode === 303) {
      return 'sign-in';
    }
    expect(response.statusCode).toBe(200);
    const main = /<main[\s\S]*<\/main>/.exec(response.body)?.[0] ?? '';
    return [...main.matchAll(/class="hd-pt-ref" dir="ltr">([A-Z0-9-]+)</g)].map(
      (match) => match[1] ?? '',
    );
  };

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
      new RedisContainer(REDIS_IMAGE).withStartupTimeout(CONTAINER_STARTUP_MS).start(),
    ]);
    owner = createDb({ url: postgres.getConnectionUri(), max: 2 });
    await owner.db.execute(sql.raw('CREATE DATABASE helpdock'));
    await owner.close();
    owner = createDb({
      url: `postgres://${postgres.getUsername()}:${postgres.getPassword()}@${postgres.getHost()}:${postgres.getPort()}/helpdock`,
      max: 2,
    });
    runtime = await createRuntime({
      env: envFor(),
      logger: createLogger({ env: { APP_ROLE: 'api', NODE_ENV: 'test', LOG_LEVEL: 'silent' } }),
    });
    app = await createApiApp({ runtime });
    seeded = await seedDevInstall({ db: runtime.db, env: envFor() });
    token = await signInForTest(app, { email: seeded.email, password: seeded.password });

    brandB = uuidv7();
    await owner.db.insert(brands).values({ id: brandB, name: 'Globex', prefix: 'GLBX' });
    await owner.db.insert(brandDomains).values({
      brandId: brandA(),
      domain: HOST_A,
      kind: 'helpcenter',
      verifiedAt: new Date(),
      isPrimary: true,
      txtToken: 'helpdock-verify=a',
    });
    await withSystem(runtime.db, brandA(), async (tx) => {
      const [brand] = await tx
        .select({ prefix: brands.prefix })
        .from(brands)
        .where(eq(brands.id, brandA()));
      prefixA = brand?.prefix ?? 'HD';
      const [support] = await tx
        .select()
        .from(departments)
        .where(eq(departments.brandId, brandA()));
      supportId = support?.id ?? '';
      const [open] = await tx
        .select()
        .from(ticketStatuses)
        .where(and(eq(ticketStatuses.brandId, brandA()), eq(ticketStatuses.isDefault, true)));
      openStatus = open?.id ?? '';
    });
    await savePortal({});
    await owner.db.execute(
      sql`update brands set settings = coalesce(settings, '{}'::jsonb) || '{"portal":{"enabled":true}}'::jsonb where id = ${brandB}`,
    );
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    await runtime?.close();
    await owner?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('the manager mark', () => {
    it('does not follow a manager to another company, so they read none of its tickets', async () => {
      const first = await addAccount('managers');
      const second = await addAccount('managers');
      const manager = await addContact({ accountId: first, accountRole: 'manager' });
      const stranger = await addContact({ accountId: second });
      const theirs = await ticketOf(stranger.id);
      const cookies = await signIn(manager);

      await patchContact(manager.id, { accountId: second });

      expect(await roleOf(manager.id)).toBe('member');
      expect(await listFor(cookies)).not.toContain(theirs);
    });

    it('is gone for somebody taken out of a company and put back', async () => {
      const account = await addAccount('managers');
      const manager = await addContact({ accountId: account, accountRole: 'manager' });

      await patchContact(manager.id, { accountId: null });
      await patchContact(manager.id, { accountId: account });

      expect(await roleOf(manager.id)).toBe('member');
    });

    it('stays through an edit that keeps the company', async () => {
      const account = await addAccount('managers');
      const manager = await addContact({ accountId: account, accountRole: 'manager' });

      await patchContact(manager.id, { name: 'Renamed', accountId: account });

      expect(await roleOf(manager.id)).toBe('manager');
    });

    it('is gone when the company is deleted', async () => {
      const account = await addAccount('managers');
      const manager = await addContact({ accountId: account, accountRole: 'manager' });

      await owner.db.delete(accounts).where(eq(accounts.id, account));

      expect(await roleOf(manager.id)).toBe('member');
    });

    it('is neither granted nor moved by a merge and its undo', async () => {
      const first = await addAccount('managers');
      const second = await addAccount('managers');
      const survivor = await addContact({ accountId: second });
      const manager = await addContact({ accountId: first, accountRole: 'manager' });

      const merged = await merge(survivor.id, manager.id);
      expect(await roleOf(survivor.id)).toBe('member');
      await undoMerge(survivor.id, merged.merges[0]?.id ?? '');

      expect([await roleOf(survivor.id), await roleOf(manager.id)]).toEqual(['member', 'manager']);
    });

    it('is not given back by an undo once staff took it from the merged contact', async () => {
      const account = await addAccount('managers');
      const survivor = await addContact({ accountId: account });
      const manager = await addContact({ accountId: account, accountRole: 'manager' });
      const merged = await merge(survivor.id, manager.id);

      await staff('PUT', inBrandA(`/accounts/${account}/portal`), {
        visibility: 'managers',
        managerContactIds: [],
      });
      await undoMerge(survivor.id, merged.merges[0]?.id ?? '');

      expect(await roleOf(manager.id)).toBe('member');
    });
  });

  describe('a merge', () => {
    it('ends the merged contact’s sessions, keeps the survivor’s, and an undo brings none back', async () => {
      const survivor = await addContact();
      const loser = await addContact();
      const kept = await signIn(survivor);
      const ended = await signIn(loser);

      const merged = await merge(survivor.id, loser.id);
      expect([await sessionsOf(survivor), await sessionsOf(loser)]).toEqual([1, 0]);
      await undoMerge(survivor.id, merged.merges[0]?.id ?? '');

      expect(await listFor(ended)).toBe('sign-in');
      expect(await listFor(kept)).not.toBe('sign-in');
    });

    it('lets a link already sent to the moved address sign in the survivor', async () => {
      const survivor = await addContact();
      const loser = await addContact();
      const link = await pendingLink(loser.email, loser.id);
      await merge(survivor.id, loser.id);

      expect(await press(link)).toEqual({ kind: 'signed-in', contactId: survivor.id });
    });

    it('ends a session even when the address stayed with the merged contact', async () => {
      const survivor = await addContact();
      const loser = await addContact();
      await signIn(loser);

      await owner.db
        .update(contacts)
        .set({ mergedIntoId: survivor.id })
        .where(eq(contacts.id, loser.id));

      expect(await sessionsOf(loser)).toBe(0);
    });
  });

  // Each change holds the contact's row while the customer asks for a link or
  // presses one, then commits: the customer waits and gets the answer that is
  // true afterwards. A deadlock would fail either side with 40P01.
  describe('a sign-in while staff change the contact', () => {
    const erase = async (tx: DbTransaction, person: Person): Promise<void> => {
      await tx.update(contacts).set({ anonymisedAt: new Date() }).where(eq(contacts.id, person.id));
      await tx
        .update(contactIdentities)
        .set({ value: `erased-${person.id}`, verified: false })
        .where(eq(contactIdentities.id, person.identityId));
    };
    const removeAddress = async (tx: DbTransaction, person: Person): Promise<void> => {
      await tx.delete(contactIdentities).where(eq(contactIdentities.id, person.identityId));
    };
    const mergeInto =
      (survivorId: string) =>
      async (tx: DbTransaction, person: Person): Promise<void> => {
        await tx
          .update(contactIdentities)
          .set({ contactId: survivorId })
          .where(eq(contactIdentities.id, person.identityId));
        await tx
          .update(contacts)
          .set({ mergedIntoId: survivorId })
          .where(eq(contacts.id, person.id));
      };

    /** Starts `signingIn` while the contact is locked, then makes `change` and commits. */
    const during = async <T>(
      person: Person,
      change: (tx: DbTransaction, person: Person) => Promise<void>,
      signingIn: () => Promise<T>,
    ): Promise<T> => {
      let answer: Promise<T> | undefined;
      await withSystem(runtime.db, brandA(), async (tx) => {
        await tx.select().from(contacts).where(eq(contacts.id, person.id)).for('update');
        answer = signingIn();
        // Long enough for it to reach the lock, or to finish were there none.
        await Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 500))]);
        await change(tx, person);
      });
      return answer as Promise<T>;
    };

    it.each([
      ['erase the contact', erase],
      ['remove the address', removeAddress],
    ])('refuses the link when staff %s', async (_change, change) => {
      const person = await addContact();
      const link = await pendingLink(person.email, person.id);

      const outcome = await during(person, change, () => press(link));

      expect(outcome).toEqual({ kind: 'expired' });
      expect([await sessionsOf(person), await linksFor(person.email)]).toEqual([0, 0]);
    });

    it('stores no link for an address erased while it was asked for', async () => {
      const person = await addContact();

      const outcome = await during(person, erase, () =>
        portalStore().issueLink({
          brandId: brandA(),
          email: person.email,
          token: newToken(),
          tokenHash: hashToken(newToken()),
          confirmUrl: (token) => `https://${HOST_A}/sign-in/confirm?token=${token}`,
          locale: 'en',
          now: new Date(),
        }),
      );

      expect([outcome, await linksFor(person.email)]).toEqual(['skipped', 0]);
    });

    it.each([true, false])(
      'signs in the survivor when the contact is merged (address verified: %s)',
      async (verified) => {
        const survivor = await addContact();
        const loser = await addContact();
        await owner.db
          .update(contactIdentities)
          .set({ verified })
          .where(eq(contactIdentities.id, loser.identityId));
        const link = await pendingLink(loser.email, loser.id);

        const outcome = await during(loser, mergeInto(survivor.id), () => press(link));

        expect(outcome).toEqual({ kind: 'signed-in', contactId: survivor.id });
        expect([await sessionsOf(survivor), await sessionsOf(loser)]).toEqual([1, 0]);
        const [identity] = await owner.db
          .select({ contactId: contactIdentities.contactId })
          .from(contactIdentities)
          .where(eq(contactIdentities.id, loser.identityId));
        expect(identity?.contactId).toBe(survivor.id);
      },
    );
  });

  describe('an erasure', () => {
    it('deletes the contact’s sessions and every link for them or for an address they held', async () => {
      const person = await addContact();
      const earlier = await addContact();
      const bystander = await addContact();
      await merge(person.id, earlier.id);
      await signIn(person);
      await pendingLink(person.email, person.id);
      await pendingLink(person.email, null);
      await pendingLink(earlier.email, null);
      await pendingLink('gone@example.com', earlier.id);
      await pendingLink(bystander.email, bystander.id);

      await staff('POST', inBrandA(`/contacts/${person.id}/anonymise`));

      expect(await sessionsOf(person)).toBe(0);
      expect(
        await Promise.all(
          [person.email, earlier.email, 'gone@example.com', bystander.email].map(linksFor),
        ),
      ).toEqual([0, 0, 0, 1]);
    });
  });

  describe('a lost identity', () => {
    it('ends the sessions and links of an address staff remove', async () => {
      const person = await addContact();
      await signIn(person);
      await pendingLink(person.email, person.id);
      // A contact keeps at least one way to reach them.
      await withSystem(runtime.db, brandA(), (tx) =>
        tx.insert(contactIdentities).values({
          brandId: brandA(),
          contactId: person.id,
          kind: 'phone',
          value: '+963944000111',
          source: 'test',
        }),
      );

      await staff('DELETE', inBrandA(`/contacts/${person.id}/identities/${person.identityId}`));

      expect([await sessionsOf(person), await linksFor(person.email)]).toEqual([0, 0]);
    });

    it('ends them when a channel takes the address off the contact', async () => {
      const person = await addContact();
      await signIn(person);
      await pendingLink(person.email, null);

      await withSystem(runtime.db, brandA(), (tx) =>
        removeIdentity(tx, brandA(), person.id, { kind: 'email', value: person.email }),
      );

      expect([await sessionsOf(person), await linksFor(person.email)]).toEqual([0, 0]);
    });

    it('ends the holder’s session when another contact proves the address is theirs', async () => {
      const holder = await addContact();
      const prover = await addContact();
      await signIn(holder);
      await owner.db
        .update(contactIdentities)
        .set({ verified: false })
        .where(eq(contactIdentities.id, holder.identityId));
      await signIn(holder);

      await withSystem(runtime.db, brandA(), (tx) =>
        attachVerifiedIdentity(tx, brandA(), prover.id, {
          kind: 'email',
          value: holder.email,
          source: 'portal.sign_in',
        }),
      );

      expect(await sessionsOf(holder)).toBe(0);
    });

    it.each([
      ['unverified', { verified: false }],
      ['given another value', { value: 'changed@example.com' }],
    ])('ends the session, as a staff write too, once the identity is %s', async (_, change) => {
      const person = await addContact();
      await signIn(person);

      await withTenant(
        runtime.db,
        {
          brandIds: [brandA()],
          departmentIds: 'all',
          principalType: 'staff',
          principalId: seeded.userId,
        },
        (tx) =>
          tx
            .update(contactIdentities)
            .set(change)
            .where(eq(contactIdentities.id, person.identityId)),
      );

      expect(await sessionsOf(person)).toBe(0);
    });
  });

  describe('the portal turned off', () => {
    it('ends every session and unspent link of the brand for good, and no other brand’s', async () => {
      const person = await addContact();
      const other = await addContact({}, brandB);
      const cookies = await signIn(person);
      await signIn(other, { brandId: brandB });
      await pendingLink(person.email, person.id);
      await pendingLink(other.email, other.id, { brandId: brandB });

      await savePortal({ enabled: false });
      await savePortal({ enabled: true });

      expect([await sessionsOf(person), await linksFor(person.email)]).toEqual([0, 0]);
      expect([await sessionsOf(other), await linksFor(other.email)]).toEqual([1, 1]);
      expect(await listFor(cookies)).toBe('sign-in');
    });

    it('ends a session still being written when the portal is turned off', async () => {
      const person = await addContact();
      let turnedOff: Promise<unknown> = Promise.resolve();

      await asSystem(runtime.db, brandA(), async (tx) => {
        await lockPortalSettings(tx, brandA());
        turnedOff = savePortal({ enabled: false });
        // Long enough for the save to commit, were nothing holding it back.
        await new Promise((resolve) => setTimeout(resolve, 500));
        await insertSession(tx, {
          brandId: brandA(),
          contactId: person.id,
          identityId: person.identityId,
          tokenHash: hashToken(newToken()),
          host: HOST_A,
          userAgentFamily: null,
          now: new Date(),
        });
      });
      await turnedOff;

      expect(await sessionsOf(person)).toBe(0);
      await savePortal({});
    });

    it('ends nothing when the brand’s other settings are saved without the portal', async () => {
      const person = await addContact();
      const cookies = await signIn(person);

      await staff('PATCH', inBrandA(''), { settings: { csatEnabled: false } });

      expect(await listFor(cookies, 'mine')).not.toBe('sign-in');
    });

    it('ends nothing when only who may sign in or the departments change', async () => {
      const person = await addContact();
      const cookies = await signIn(person);
      await pendingLink(person.email, person.id);

      await savePortal({ newCustomers: true, departmentIds: [supportId] });

      expect([await sessionsOf(person), await linksFor(person.email)]).toEqual([1, 1]);
      expect(await listFor(cookies, 'mine')).not.toBe('sign-in');
      await savePortal({});
    });

    it('ends them when the brand is deleted, and a restore brings none back', async () => {
      const person = await addContact();
      const cookies = await signIn(person);
      await pendingLink(person.email, person.id);
      const deletion = `/api/install/brands/${brandA()}/deletion`;

      await staff('POST', deletion, { confirmPrefix: prefixA });
      expect([await sessionsOf(person), await linksFor(person.email)]).toEqual([0, 0]);
      await staff('DELETE', deletion);

      expect(await listFor(cookies)).toBe('sign-in');
    });
  });

  describe('a live session after a change of scope', () => {
    it('reads the new company’s scope, and tickets follow their requester', async () => {
      const first = await addAccount('all');
      const second = await addAccount('all');
      const mover = await addContact({ accountId: first });
      const here = await addContact({ accountId: first });
      const there = await addContact({ accountId: second });
      const moverTicket = await ticketOf(mover.id);
      const hereTicket = await ticketOf(here.id);
      const thereTicket = await ticketOf(there.id);
      const moverCookies = await signIn(mover);
      const hereCookies = await signIn(here);
      const thereCookies = await signIn(there);
      expect(await listFor(moverCookies)).toEqual(
        expect.arrayContaining([moverTicket, hereTicket]),
      );

      await patchContact(mover.id, { accountId: second });

      const after = await listFor(moverCookies);
      expect(after).toEqual(expect.arrayContaining([moverTicket, thereTicket]));
      expect(after).not.toContain(hereTicket);
      expect(await listFor(hereCookies)).not.toContain(moverTicket);
      expect(await listFor(thereCookies)).toContain(moverTicket);

      await patchContact(mover.id, { accountId: first });

      expect(await listFor(moverCookies)).toContain(hereTicket);
      expect(await listFor(thereCookies)).not.toContain(moverTicket);
      expect(await sessionsOf(mover)).toBe(1);
    });

    it('survives its company being deleted and its visibility changing', async () => {
      const account = await addAccount('all');
      const member = await addContact({ accountId: account });
      const coworker = await addContact({ accountId: account });
      const theirs = await ticketOf(coworker.id);
      const cookies = await signIn(member);
      expect(await listFor(cookies)).toContain(theirs);

      await staff('PUT', inBrandA(`/accounts/${account}/portal`), {
        visibility: 'own',
        managerContactIds: [],
      });
      expect(await listFor(cookies)).not.toContain(theirs);
      await owner.db.delete(accounts).where(eq(accounts.id, account));

      expect(await listFor(cookies)).not.toBe('sign-in');
      expect(await sessionsOf(member)).toBe(1);
    });
  });

  describe('the nightly sweep', () => {
    it('removes the brand’s expired sessions and links a day past their expiry, and nothing else', async () => {
      const person = await addContact();
      const other = await addContact({}, brandB);
      const long = new Date(Date.now() - 31 * 24 * HOUR_MS);
      await signIn(person);
      await signIn(person, { now: long });
      await signIn(other, { brandId: brandB, now: long });
      const expired = (hours: number) => new Date(Date.now() - hours * HOUR_MS);
      await pendingLink('old@example.com', null, { expiresAt: expired(25) });
      const spent = await pendingLink('spent@example.com', null, { expiresAt: expired(25) });
      await owner.db
        .update(customerSignInTokens)
        .set({ spentAt: expired(26) })
        .where(eq(customerSignInTokens.tokenHash, hashToken(spent)));
      await pendingLink('recent@example.com', null, { expiresAt: expired(23) });
      await pendingLink('old-b@example.com', null, {
        expiresAt: expired(25),
        brandId: brandB,
      });

      await runBrandRetention({
        db: runtime.db,
        brandId: brandA(),
        jobId: 'maintenance.retention.test',
        batchSize: 1,
      });

      expect([await sessionsOf(person), await sessionsOf(other)]).toEqual([1, 1]);
      expect(
        await Promise.all(
          ['old@example.com', 'spent@example.com', 'recent@example.com', 'old-b@example.com'].map(
            linksFor,
          ),
        ),
      ).toEqual([0, 0, 1, 1]);
    });
  });
});
