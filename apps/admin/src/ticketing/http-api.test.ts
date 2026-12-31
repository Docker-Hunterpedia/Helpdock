import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAuthError } from '../auth/api.js';
import { HttpTransport } from '../auth/http-transport.js';
import { isTicketingError } from './api.js';
import { isFieldValidationError } from './field-errors.js';
import { HttpTicketingApi } from './http-api.js';

/**
 * The adapter against a stubbed `fetch`: what it sends, what it parses, and
 * what it makes of a refusal. That the endpoints behind it behave is the api's
 * integration suite.
 */

const NO_LABEL = { en: null, ar: null };
const BRAND = '0192c3f0-1a2b-7c3d-8e4f-000000000001';
const DEPARTMENT = '0192c3f0-1a2b-7c3d-8e4f-0000000000d1';
const TEAM = '0192c3f0-1a2b-7c3d-8e4f-0000000000c1';
const USER = '0192c3f0-1a2b-7c3d-8e4f-00000000000b';

const department = {
  id: DEPARTMENT,
  name: 'Billing',
  nameAr: null,
  sortOrder: 0,
  defaultTeamId: null,
  defaultTeamName: null,
  teamCount: 0,
  memberCount: 0,
};

const team = {
  id: TEAM,
  departmentId: DEPARTMENT,
  name: 'Front line',
  sortOrder: 0,
  members: [],
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ticketingFailure = (reason: string, status = 409): Response =>
  json(
    { error: { code: 'conflict', message: 'no', requestId: 'r1', ticketing: { reason } } },
    status,
  );

let fetchMock: ReturnType<typeof vi.fn>;
let api: HttpTicketingApi;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  api = new HttpTicketingApi(new HttpTransport());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const lastCall = (): { url: string; init: RequestInit } => {
  const call = fetchMock.mock.calls.at(-1);
  if (call === undefined) {
    throw new Error('fetch was not called');
  }

  return { url: String(call[0]), init: call[1] as RequestInit };
};

describe('departments', () => {
  it('asks the brand for its departments and parses the list', async () => {
    fetchMock.mockResolvedValue(json({ departments: [department] }));

    const list = await api.departments(BRAND);

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/departments`);
    expect(list.departments[0]?.name).toBe('Billing');
  });

  it('posts a new one', async () => {
    fetchMock.mockResolvedValue(json(department));

    await api.createDepartment(BRAND, { name: 'Billing', nameAr: null });

    const { url, init } = lastCall();
    expect(init.method).toBe('POST');
    expect(url).toBe(`/api/brands/${BRAND}/departments`);
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Billing', nameAr: null });
  });

  it('patches one by id', async () => {
    fetchMock.mockResolvedValue(json({ ...department, name: 'Payments' }));

    const updated = await api.updateDepartment(BRAND, DEPARTMENT, { name: 'Payments' });

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/departments/${DEPARTMENT}`);
    expect(updated.name).toBe('Payments');
  });

  it('sends the whole order to the reorder endpoint', async () => {
    fetchMock.mockResolvedValue(json({ departments: [department] }));

    await api.reorderDepartments(BRAND, [DEPARTMENT]);

    const { url, init } = lastCall();
    expect(url).toBe(`/api/brands/${BRAND}/departments/reorder`);
    expect(JSON.parse(String(init.body))).toEqual({ departmentIds: [DEPARTMENT] });
  });

  it('turns a 204 delete into nothing at all', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(api.deleteDepartment(BRAND, DEPARTMENT)).resolves.toBeUndefined();
    expect(lastCall().init.method).toBe('DELETE');
  });
});

describe('teams and members', () => {
  it('reads, creates, renames and deletes under the department', async () => {
    // A fresh `Response` per call: a body can only be read once, and this test
    // makes four requests.
    fetchMock.mockImplementation(() => json({ teams: [team] }));

    await api.teams(BRAND, DEPARTMENT);
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/departments/${DEPARTMENT}/teams`);

    await api.createTeam(BRAND, DEPARTMENT, 'Front line');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ name: 'Front line' });

    await api.renameTeam(BRAND, DEPARTMENT, TEAM, 'Tier 1');
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/departments/${DEPARTMENT}/teams/${TEAM}`);
    expect(lastCall().init.method).toBe('PATCH');

    await api.deleteTeam(BRAND, DEPARTMENT, TEAM);
    expect(lastCall().init.method).toBe('DELETE');
  });

  it('adds and removes a member on the team’s own path', async () => {
    fetchMock.mockImplementation(() => json({ teams: [team] }));

    await api.addMember(BRAND, DEPARTMENT, TEAM, USER);
    expect(lastCall().url).toBe(
      `/api/brands/${BRAND}/departments/${DEPARTMENT}/teams/${TEAM}/members`,
    );

    await api.removeMember(BRAND, DEPARTMENT, TEAM, USER);
    expect(lastCall().url).toBe(
      `/api/brands/${BRAND}/departments/${DEPARTMENT}/teams/${TEAM}/members/${USER}`,
    );
  });

  it('reads the picker from the eligible-members endpoint', async () => {
    fetchMock.mockResolvedValue(json({ members: [] }));

    await api.eligibleMembers(BRAND, DEPARTMENT);

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/departments/${DEPARTMENT}/eligible-members`);
  });
});

describe('the brand', () => {
  it('reads and patches it', async () => {
    const brand = {
      id: BRAND,
      name: 'Helpdock',
      prefix: 'HD',
      defaultLocale: 'en',
      timezone: 'UTC',
      status: 'active',
      settings: { autoAwaitOnAgentReply: true, reopenPolicy: { kind: 'never' } },
    };
    fetchMock.mockImplementation(() => json(brand));

    expect((await api.brand(BRAND)).prefix).toBe('HD');

    await api.updateBrand(BRAND, { name: 'Renamed' });
    expect(lastCall().init.method).toBe('PATCH');
    expect(lastCall().url).toBe(`/api/brands/${BRAND}`);
  });
});

describe('the brand’s languages', () => {
  it('reads them from the brand’s languages route', async () => {
    const english = {
      locale: 'en',
      completeness: 100,
      beta: false,
      aiEvaluated: true,
      publishedArticles: 3,
      texts: { total: 0, missing: 0 },
      missingTexts: [],
    };
    fetchMock.mockResolvedValue(
      json({ defaultLocale: 'en', totalArticles: 3, enabled: [english], available: [] }),
    );

    expect((await api.brandLanguages(BRAND)).enabled).toEqual([english]);
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/languages`);
  });
});

describe('a response the two sides disagree about', () => {
  it('fails at the adapter rather than three components deep', async () => {
    fetchMock.mockResolvedValue(json({ departments: [{ id: DEPARTMENT, name: 'Billing' }] }));

    await expect(api.departments(BRAND)).rejects.toThrow();
  });
});

describe('a refusal', () => {
  it('arrives as a ticketing error carrying the code, not a sentence', async () => {
    fetchMock.mockResolvedValue(ticketingFailure('last-department'));

    const error = await api.deleteDepartment(BRAND, DEPARTMENT).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect(isTicketingError(error) && error.reason).toBe('last-department');
  });

  it('is a permission answer when the actor does not lead the department', async () => {
    fetchMock.mockResolvedValue(ticketingFailure('out-of-scope', 403));

    const error = await api.updateDepartment(BRAND, DEPARTMENT, { name: 'x' }).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect(isTicketingError(error) && error.reason).toBe('out-of-scope');
  });
});

// --------------------------------------------------------------------- M1-06

const TAG = '0192c3f0-1a2b-7c3d-8e4f-000000000101';
const FIELD = '0192c3f0-1a2b-7c3d-8e4f-000000000201';
const TEMPLATE = '0192c3f0-1a2b-7c3d-8e4f-000000000301';

const tag = { id: TAG, name: 'Refund', nameAr: null, color: 'info', sortOrder: 0, ticketCount: 2 };

const field = {
  id: FIELD,
  target: 'ticket',
  key: 'tier',
  label: 'Plan tier',
  labelAr: null,
  type: 'select',
  options: ['gold'],
  optionCodes: {},
  required: false,
  requiredToClose: false,
  agentVisible: true,
  pinned: false,
  sortOrder: 0,
};

const template = {
  id: TEMPLATE,
  name: 'Refund request',
  departmentId: null,
  priority: 'medium',
  subject: 'Refund',
  bodyText: 'Hello',
  defaultTagIds: [],
  customDefaults: {},
  usageCount: 0,
};

describe('tags', () => {
  it('asks the brand for its tags and parses the list', async () => {
    fetchMock.mockResolvedValue(json({ tags: [tag] }));

    await expect(api.tags(BRAND)).resolves.toEqual({ tags: [tag] });
    expect(lastCall().url).toContain(`/brands/${BRAND}/tags`);
  });

  it('creates one', async () => {
    fetchMock.mockResolvedValue(json(tag));

    await api.createTag(BRAND, { name: 'Refund', color: 'info' });

    expect(lastCall().init.method).toBe('POST');
  });

  it('updates one', async () => {
    fetchMock.mockResolvedValue(json(tag));

    await api.updateTag(BRAND, TAG, { color: 'success' });

    expect(lastCall().url).toContain(`/tags/${TAG}`);
    expect(lastCall().init.method).toBe('PATCH');
  });

  it('sends the whole order', async () => {
    fetchMock.mockResolvedValue(json({ tags: [tag] }));

    await api.reorderTags(BRAND, [TAG]);

    expect(lastCall().url).toContain('/tags/reorder');
    expect(String(lastCall().init.body)).toContain(TAG);
  });

  it('reads the usage before a delete', async () => {
    fetchMock.mockResolvedValue(json({ tagId: TAG, ticketCount: 4 }));

    await expect(api.tagUsage(BRAND, TAG)).resolves.toEqual({ tagId: TAG, ticketCount: 4 });
    expect(lastCall().url).toContain(`/tags/${TAG}/usage`);
  });

  it('deletes one', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await api.deleteTag(BRAND, TAG);

    expect(lastCall().init.method).toBe('DELETE');
  });

  it('turns a duplicate name into the refusal the screen knows', async () => {
    fetchMock.mockResolvedValue(ticketingFailure('name-taken'));

    const failure = await api
      .createTag(BRAND, { name: 'Refund', color: 'info' })
      .catch((error: unknown) => error);

    expect(isTicketingError(failure)).toBe(true);
  });
});

describe('custom fields', () => {
  it('asks for every target at once when none is named', async () => {
    fetchMock.mockResolvedValue(json({ fields: [field], customerIdLabel: NO_LABEL }));

    await expect(api.customFields(BRAND)).resolves.toEqual({
      fields: [field],
      customerIdLabel: NO_LABEL,
    });
    expect(lastCall().url).not.toContain('target=');
  });

  it('narrows to one target when one is', async () => {
    fetchMock.mockResolvedValue(json({ fields: [field], customerIdLabel: NO_LABEL }));

    await api.customFields(BRAND, 'contact');

    expect(lastCall().url).toContain('target=contact');
  });

  it('creates one', async () => {
    fetchMock.mockResolvedValue(json(field));

    await api.createCustomField(BRAND, {
      target: 'ticket',
      key: 'tier',
      label: 'Plan tier',
      type: 'select',
      options: ['gold'],
      optionCodes: {},
      required: false,
      requiredToClose: false,
      agentVisible: true,
      pinned: false,
    });

    expect(lastCall().init.method).toBe('POST');
  });

  it('carries force on an update, which is how an option in use is removed', async () => {
    fetchMock.mockResolvedValue(json(field));

    await api.updateCustomField(BRAND, FIELD, { options: [], force: true });

    expect(String(lastCall().init.body)).toContain('"force":true');
  });

  it('sends the target with a reorder, because each target has its own order', async () => {
    fetchMock.mockResolvedValue(json({ fields: [field], customerIdLabel: NO_LABEL }));

    await api.reorderCustomFields(BRAND, 'ticket', [FIELD]);

    expect(String(lastCall().init.body)).toContain('"target":"ticket"');
  });

  it('renames Customer id and reads the names back', async () => {
    fetchMock.mockResolvedValue(json({ en: 'Passport number', ar: null }));

    await expect(
      api.updateCustomerIdLabel(BRAND, { en: 'Passport number', ar: null }),
    ).resolves.toEqual({ en: 'Passport number', ar: null });
    expect(lastCall().init.method).toBe('PATCH');
    expect(lastCall().url).toContain('/custom-fields/customer-id-label');
  });

  it('reads the usage, options included', async () => {
    fetchMock.mockResolvedValue(json({ fieldId: FIELD, rows: 3, optionRows: { gold: 2 } }));

    await expect(api.customFieldUsage(BRAND, FIELD)).resolves.toEqual({
      fieldId: FIELD,
      rows: 3,
      optionRows: { gold: 2 },
    });
  });

  it('deletes one', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await api.deleteCustomField(BRAND, FIELD);

    expect(lastCall().init.method).toBe('DELETE');
  });
});

describe('ticket templates', () => {
  it('asks the brand for its templates', async () => {
    fetchMock.mockResolvedValue(json({ templates: [template] }));

    await expect(api.ticketTemplates(BRAND)).resolves.toEqual({ templates: [template] });
  });

  it('creates one', async () => {
    fetchMock.mockResolvedValue(json(template));

    await api.createTicketTemplate(BRAND, {
      name: 'Refund request',
      priority: 'medium',
      subject: 'Refund',
      bodyText: 'Hello',
      defaultTagIds: [],
      customDefaults: {},
    });

    expect(lastCall().init.method).toBe('POST');
  });

  it('updates one', async () => {
    fetchMock.mockResolvedValue(json(template));

    await api.updateTicketTemplate(BRAND, TEMPLATE, { priority: 'high' });

    expect(lastCall().url).toContain(`/ticket-templates/${TEMPLATE}`);
  });

  it('deletes one', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await api.deleteTicketTemplate(BRAND, TEMPLATE);

    expect(lastCall().init.method).toBe('DELETE');
  });

  it('asks the api to render the preview rather than filling it here', async () => {
    fetchMock.mockResolvedValue(
      json({ subject: 'Refund for Mona', bodyText: 'Hello Mona', unknownPlaceholders: [] }),
    );

    await expect(api.previewTicketTemplate(BRAND, TEMPLATE)).resolves.toMatchObject({
      subject: 'Refund for Mona',
    });
    expect(lastCall().url).toContain('/preview');
  });
});

describe('the block list (M1-11)', () => {
  const BLOCKED = '0192c3f0-1a2b-7c3d-8e4f-0000000bb001';
  const row = {
    id: BLOCKED,
    kind: 'domain',
    value: 'promo-deals.biz',
    createdByName: 'Lina',
    sourceTicketId: null,
    droppedCount: 112,
    lastDroppedAt: null,
    createdAt: '2026-09-12T09:00:00.000Z',
  };

  it('reads the list', async () => {
    fetchMock.mockResolvedValue(json({ senders: [row] }));

    const { senders } = await api.blockedSenders(BRAND);

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/blocked-senders`);
    expect(senders[0]?.droppedCount).toBe(112);
  });

  it('blocks a sender with the kind and the value as typed', async () => {
    fetchMock.mockResolvedValue(json(row, 201));

    await api.blockSender(BRAND, { kind: 'domain', value: '@Promo-Deals.biz' });

    expect(lastCall().init.method).toBe('POST');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      kind: 'domain',
      value: '@Promo-Deals.biz',
    });
  });

  it('turns the brand’s own domain into the refusal the card draws', async () => {
    fetchMock.mockResolvedValue(ticketingFailure('sender-is-own'));

    const error = await api
      .blockSender(BRAND, { kind: 'domain', value: 'helpdock.com' })
      .catch((caught: unknown) => caught);

    expect(isTicketingError(error) && error.reason).toBe('sender-is-own');
  });

  it('unblocks by id', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await api.unblockSender(BRAND, BLOCKED);

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/blocked-senders/${BLOCKED}`);
    expect(lastCall().init.method).toBe('DELETE');
  });

  it('saves the Spam tab’s setting on its own narrow route', async () => {
    fetchMock.mockResolvedValue(json({ offerBlockSender: false }));

    const settings = await api.updateSpamSettings(BRAND, { offerBlockSender: false });

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/ticketing/spam-settings`);
    expect(lastCall().init.method).toBe('PATCH');
    expect(settings.offerBlockSender).toBe(false);
  });
});

describe('assignment (M1-07)', () => {
  const setting = {
    departmentId: DEPARTMENT,
    name: 'Billing',
    nameAr: null,
    mode: 'round_robin',
    loadCap: 8,
    autoUnassignOffline: true,
    autoUnassignAfterMinutes: 15,
    idleAwayMinutes: 30,
    onUnassign: 'leave_unassigned',
    agentsOnline: 1,
    agentsInRotation: 2,
  };
  const agent = {
    userId: USER,
    name: 'Omar Nasser',
    role: 'agent',
    presence: 'online',
    openCount: 3,
    inRotation: true,
    skills: [],
    editable: true,
  };

  it('reads every department the viewer leads', async () => {
    fetchMock.mockResolvedValue(json({ departments: [setting] }));

    const list = await api.assignment(BRAND);

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/assignment`);
    expect(list.departments[0]?.mode).toBe('round_robin');
  });

  it('patches one department', async () => {
    fetchMock.mockResolvedValue(json({ ...setting, loadCap: null }));

    const saved = await api.updateAssignment(BRAND, DEPARTMENT, { loadCap: null });

    const { url, init } = lastCall();
    expect(init.method).toBe('PATCH');
    expect(url).toBe(`/api/brands/${BRAND}/assignment/${DEPARTMENT}`);
    expect(JSON.parse(String(init.body))).toEqual({ loadCap: null });
    expect(saved.loadCap).toBeNull();
  });

  it('patches the idle limit, and turns it off with null (M14-18)', async () => {
    fetchMock.mockResolvedValue(json({ ...setting, idleAwayMinutes: null }));

    const saved = await api.updateAssignment(BRAND, DEPARTMENT, { idleAwayMinutes: null });

    expect(JSON.parse(String(lastCall().init.body))).toEqual({ idleAwayMinutes: null });
    expect(saved.idleAwayMinutes).toBeNull();
  });

  it('reads and patches the agents of one department', async () => {
    fetchMock.mockResolvedValue(json({ departmentId: DEPARTMENT, loadCap: 8, agents: [agent] }));
    const list = await api.assignmentAgents(BRAND, DEPARTMENT);
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/assignment/${DEPARTMENT}/agents`);
    expect(list.agents[0]?.name).toBe('Omar Nasser');

    fetchMock.mockResolvedValue(json({ ...agent, inRotation: false }));
    const updated = await api.updateAssignmentAgent(BRAND, DEPARTMENT, USER, { inRotation: false });
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/assignment/${DEPARTMENT}/agents/${USER}`);
    expect(updated.inRotation).toBe(false);
  });

  it('turns the ceiling refusal into a code', async () => {
    fetchMock.mockResolvedValue(ticketingFailure('out-of-scope', 403));

    const error = await api
      .updateAssignment(BRAND, DEPARTMENT, { mode: 'manual' })
      .catch((thrown: unknown) => thrown);

    expect(isTicketingError(error) && error.reason).toBe('out-of-scope');
  });
});

describe('the Feedback tab (M1-12)', () => {
  it('patches the three toggles and parses the settings back', async () => {
    fetchMock.mockResolvedValue(json({ timeTrackingEnabled: true }));

    const settings = await api.updateFeedback(BRAND, { timeTrackingEnabled: true });

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/ticketing/feedback`);
    expect(lastCall().init.method).toBe('PATCH');
    expect(settings).toMatchObject({ timeTrackingEnabled: true, csatEnabled: true });
  });

  it('turns a refusal into its reason', async () => {
    fetchMock.mockResolvedValue(ticketingFailure('time-tracking-off'));

    await expect(api.updateFeedback(BRAND, { csatEnabled: false })).rejects.toMatchObject({
      reason: 'time-tracking-off',
    });
  });
});

describe('the Priorities page (M1-02)', () => {
  it('puts the four rows and parses the stored names back', async () => {
    fetchMock.mockResolvedValue(json({ priorityLabels: { high: { en: 'P2' } } }));

    const settings = await api.updatePriorityLabels(BRAND, { high: { en: 'P2' }, low: {} });

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/priority-labels`);
    expect(lastCall().init.method).toBe('PUT');
    expect(lastCall().init.body).toBe(JSON.stringify({ high: { en: 'P2' }, low: {} }));
    expect(settings.priorityLabels).toEqual({ high: { en: 'P2' } });
  });

  it('turns a 400 that names fields into a field error, which is still the one-sentence failure', async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          error: {
            code: 'validation_failed',
            message: 'no',
            requestId: 'r1',
            fields: [{ path: 'high.en', message: 'Already used by urgent' }],
          },
        },
        400,
      ),
    );

    const error = await api
      .updatePriorityLabels(BRAND, { high: { en: 'P1' } })
      .catch((thrown: unknown) => thrown);

    expect(isFieldValidationError(error) && error.fields).toEqual([
      { path: 'high.en', message: 'Already used by urgent' },
    ]);
    expect(isAuthError(error) && error.code).toBe('unavailable');
  });
});

describe('macros (M3-06)', () => {
  const MACRO = '0192c3f0-1a2b-7c3d-8e4f-000000000701';
  const macro = {
    id: MACRO,
    kind: 'canned',
    name: 'Shipping fees explained',
    scope: 'shared',
    departmentId: null,
    bodies: { en: 'Hi', ar: '' },
    shortcut: null,
    actions: [],
    lastUsedAt: null,
    useCount: 0,
    updatedAt: '2026-09-24T10:00:00.000Z',
    updatedById: null,
    canEdit: true,
  };

  it('lists with only the filters that are set', async () => {
    fetchMock.mockImplementation(async () => json({ macros: [macro] }));

    expect((await api.macros(BRAND)).macros[0]?.name).toBe('Shipping fees explained');
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/macros`);

    await api.macros(BRAND, { departmentId: DEPARTMENT, q: '' });
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/macros?departmentId=${DEPARTMENT}`);
  });

  it('creates, updates and deletes', async () => {
    fetchMock.mockResolvedValueOnce(json(macro, 201));
    await api.createMacro(BRAND, {
      kind: 'canned',
      name: 'Shipping fees explained',
      scope: 'shared',
      departmentId: null,
      bodies: { en: 'Hi', ar: '' },
      shortcut: null,
      actions: [],
    });
    expect(lastCall().init.method).toBe('POST');

    fetchMock.mockResolvedValueOnce(json({ ...macro, name: 'Shipping' }));
    expect((await api.updateMacro(BRAND, MACRO, { name: 'Shipping' })).name).toBe('Shipping');
    expect(lastCall().url).toBe(`/api/brands/${BRAND}/macros/${MACRO}`);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await api.deleteMacro(BRAND, MACRO);
    expect(lastCall().init.method).toBe('DELETE');
  });
});

describe('the Customer portal page (M21-06)', () => {
  it('puts the whole portal block to its own route and parses it back', async () => {
    const body = { enabled: true, newCustomers: false, departmentIds: [DEPARTMENT] };
    fetchMock.mockResolvedValue(json(body));

    await expect(api.updatePortalSettings(BRAND, body)).resolves.toEqual(body);

    expect(lastCall().url).toBe(`/api/brands/${BRAND}/portal-settings`);
    expect(lastCall().init.method).toBe('PUT');
    expect(JSON.parse(String(lastCall().init.body))).toEqual(body);
  });

  it('fails on an answer that is not the portal block', async () => {
    fetchMock.mockResolvedValue(json({ enabled: 'yes' }));

    await expect(
      api.updatePortalSettings(BRAND, { enabled: true, newCustomers: false, departmentIds: 'all' }),
    ).rejects.toBeDefined();
  });
});
