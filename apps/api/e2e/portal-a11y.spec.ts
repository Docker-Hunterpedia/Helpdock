import { type BrowserContext, expect, type Page } from '@playwright/test';
import { HELP_CENTER_PORTAL_URL } from './fixtures.ts';
import {
  emailedLink,
  path,
  reflowProblems,
  requestLink,
  signIn,
  strings,
  tabCycle,
  test,
  violations,
  ZOOMS,
} from './help-center-pages.ts';
import { a11yWorld } from './portal-fixtures.ts';

/**
 * The accessibility run of the customer portal (M21-10; WCAG 2.1 A and AA,
 * DESIGN §10; results in `docs/completed/accessibility-audit.md`): the passes
 * the help center's specs make, over every state a customer can reach, once
 * per language (the `en` and `ar` projects) — axe in both schemes, reflow at
 * 200 % and 400 % zoom, a focus ring on every Tab stop in forced colours,
 * errors tied to their fields, and mixed-direction text.
 *
 * The server is `help-center-server.ts`'s portal twin. Nothing here changes a
 * ticket. The file signs in once per language and runs serially: the server
 * allows five link requests per address.
 */

test.use({ reducedMotion: 'reduce', baseURL: HELP_CENTER_PORTAL_URL });
test.describe.configure({ mode: 'serial' });

type Locale = 'en' | 'ar';
type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;

let session: Cookies = [];
let spentLink = '';

test.beforeAll(async ({ browser, pageLocale }) => {
  const context = await browser.newContext({ baseURL: HELP_CENTER_PORTAL_URL });
  const page = await context.newPage();
  spentLink = await signIn(page, pageLocale, a11yWorld(pageLocale).email);
  session = await context.cookies();
  await context.close();
});

/** An address no other visit has used, so no state spends another's five links. */
const freshAddress = (): string => `a11y-${crypto.randomUUID().slice(0, 8)}@acme.example`;

interface State {
  readonly name: string;
  readonly signedIn: boolean;
  readonly status?: number;
  /** Brings a fresh page to the state; answers the status of the page it ends on. */
  readonly open: (page: Page, locale: Locale) => Promise<number | undefined>;
}

const visit =
  (rest: (locale: Locale) => string) =>
  async (page: Page, locale: Locale): Promise<number | undefined> => {
    const url = rest(locale);
    const separator = url.includes('?') ? '&' : '?';
    return (await page.goto(path(`${url}${separator}lang=${locale}`)))?.status();
  };

/** The status of the page a form post lands on. */
const posted = async (page: Page, press: () => Promise<void>): Promise<number> => {
  const response = page.waitForResponse(
    (candidate) => candidate.request().method() === 'POST' && candidate.status() !== 303,
  );
  await press();
  const status = (await response).status();
  await page.waitForLoadState();
  return status;
};

const ticket = (ref: (world: ReturnType<typeof a11yWorld>) => string) =>
  visit((locale) => `/tickets/${ref(a11yWorld(locale))}`);

const press = (page: Page, locale: Locale, key: string): Promise<void> =>
  page.getByRole('button', { name: strings(locale)(key) }).click();

const signInState = (name: string, status: number, email: () => string, before = 0): State => ({
  name,
  signedIn: false,
  status,
  open: async (page, locale) => {
    const address = email();
    for (let n = 0; n < before; n += 1) {
      await requestLink(page, locale, address);
    }
    return posted(page, () => requestLink(page, locale, address));
  },
});

const EXE = Buffer.from('MZ');

const replyState = (name: string, file: boolean): State => ({
  name,
  signedIn: true,
  status: 422,
  open: async (page, locale) => {
    await ticket((world) => world.waitingRef)(page, locale);
    if (file) {
      await page
        .getByRole('textbox', { name: strings(locale)('portal.ticket.reply.label') })
        .fill('.');
      await page
        .locator('input[type="file"]')
        .setInputFiles({ name: 'setup.exe', mimeType: 'application/x-msdownload', buffer: EXE });
    }
    return posted(page, () => press(page, locale, 'portal.ticket.reply.send'));
  },
});

const STATES: readonly State[] = [
  { name: 'sign in', signedIn: false, status: 200, open: visit(() => '/sign-in') },
  signInState('sign in, malformed address', 422, () => 'not an address'),
  signInState('sign in, too many links', 429, freshAddress, 5),
  signInState('check your email', 200, freshAddress),
  {
    name: 'Continue',
    signedIn: false,
    status: 200,
    open: async (page, locale) => {
      const email = freshAddress();
      await requestLink(page, locale, email);
      return (await page.goto(await emailedLink(page, email)))?.status();
    },
  },
  {
    name: 'expired link',
    signedIn: false,
    status: 410,
    open: visit(() => '/sign-in/confirm?token=nothing'),
  },
  {
    name: 'used link',
    signedIn: false,
    status: 410,
    open: async (page) => (await page.goto(spentLink))?.status(),
  },
  {
    name: 'stale form',
    signedIn: false,
    status: 403,
    open: async (page, locale) => {
      await page.goto(path(`/sign-in?lang=${locale}`));
      await page.locator('input[name="csrf"]').evaluate((input: HTMLInputElement) => {
        input.value = 'stale';
      });
      await page.locator('input[name="email"]').fill(freshAddress());
      return posted(page, () => press(page, locale, 'portal.signIn.submit'));
    },
  },
  { name: 'list, Mine', signedIn: true, status: 200, open: visit(() => '/tickets') },
  {
    name: 'list, Company',
    signedIn: true,
    status: 200,
    open: visit(() => '/tickets?scope=company'),
  },
  { name: 'list, Solved', signedIn: true, status: 200, open: visit(() => '/tickets?state=solved') },
  {
    name: 'list, search with nothing found',
    signedIn: true,
    status: 200,
    open: visit(() => '/tickets?q=warranty-zzz'),
  },
  {
    name: 'ticket, own',
    signedIn: true,
    status: 200,
    open: ticket((world) => world.ownRef),
  },
  {
    name: 'ticket, waiting for the customer',
    signedIn: true,
    status: 200,
    open: ticket((world) => world.waitingRef),
  },
  {
    name: 'ticket, a coworker’s',
    signedIn: true,
    status: 200,
    open: ticket((world) => world.coworkersRef),
  },
  replyState('ticket, empty reply', false),
  replyState('ticket, refused file', true),
  {
    name: 'solved ticket with the rating',
    signedIn: true,
    status: 200,
    open: ticket((world) => world.solvedRef),
  },
  {
    name: 'solved ticket, reply opened',
    signedIn: true,
    status: 200,
    open: async (page, locale) => {
      const status = await ticket((world) => world.solvedRef)(page, locale);
      await page
        .locator('summary', { hasText: strings(locale)('portal.ticket.solved.reply') })
        .click();
      return status;
    },
  },
  {
    name: 'solved ticket, rated',
    signedIn: true,
    status: 200,
    open: ticket((world) => world.ratedRef),
  },
  { name: 'closed ticket', signedIn: true, status: 200, open: ticket((world) => world.closedRef) },
  {
    name: 'new ticket',
    signedIn: true,
    status: 200,
    open: visit((locale) => `/tickets/new?about=${a11yWorld(locale).closedRef}`),
  },
  {
    name: 'new ticket, errors',
    signedIn: true,
    status: 422,
    open: async (page, locale) => {
      await visit(() => '/tickets/new')(page, locale);
      return posted(page, () => press(page, locale, 'portal.newTicket.send'));
    },
  },
  {
    name: 'ticket not found',
    signedIn: true,
    status: 404,
    open: visit(() => '/tickets/HD-9999'),
  },
  {
    name: 'header menu open',
    signedIn: true,
    status: 200,
    open: async (page, locale) => {
      const status = await visit(() => '/tickets')(page, locale);
      await page.locator('header summary').click();
      return status;
    },
  },
];

const reach = async (page: Page, locale: Locale, state: State): Promise<void> => {
  await page.context().clearCookies();
  if (state.signedIn) {
    await page.context().addCookies(session);
  }
  expect(await state.open(page, locale), `${state.name}: status`).toBe(state.status);
  await page.evaluate(() => document.fonts.ready);
};

/** Runs a check over every state and gathers what it found, so one run names every problem. */
const overStates = async (
  page: Page,
  locale: Locale,
  check: (state: State) => Promise<string[]>,
): Promise<string[]> => {
  const found: string[] = [];
  for (const state of STATES) {
    await reach(page, locale, state);
    found.push(...(await check(state)).map((line) => `${state.name}: ${line}`));
  }
  return found;
};

for (const scheme of ['light', 'dark'] as const) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme });

    test('every state passes axe', async ({ page, pageLocale }) => {
      expect(await overStates(page, pageLocale, () => violations(page))).toEqual([]);
    });
  });
}

for (const [zoom, viewport] of ZOOMS) {
  test.describe(zoom, () => {
    test.use({ viewport });

    test('every state reflows: no sideways scroll, every control reachable, no text cut off', async ({
      page,
      pageLocale,
    }) => {
      expect(await overStates(page, pageLocale, () => reflowProblems(page))).toEqual([]);
    });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme}, forced colours`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
    });

    test('every Tab stop of every state draws a focus ring, and Tab reaches every control', async ({
      page,
      pageLocale,
    }) => {
      const found = await overStates(page, pageLocale, async () => {
        expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
        const { stops, unreached } = await tabCycle(page);
        expect(stops.length, 'stops').toBeGreaterThan(1);
        return [
          ...stops
            .filter((stop) => !stop.ring || !stop.visible)
            .map((stop) => `${stop.name} has no ring or is hidden`),
          ...unreached.map((name) => `${name} was never reached by Tab`),
        ];
      });
      expect(found).toEqual([]);
    });

    test('the current filters and "My tickets" are told apart without colour', async ({
      page,
      pageLocale,
    }) => {
      const t = strings(pageLocale);
      await page.context().addCookies(session);
      await page.goto(path(`/tickets?lang=${pageLocale}`));
      const edge = (selector: string) =>
        page
          .locator(selector)
          .first()
          .evaluate((element) => {
            const style = getComputedStyle(element);
            return `${style.borderTopWidth} ${style.borderTopStyle}, ${style.textDecorationLine}`;
          });
      for (const group of ['portal.list.scopeLabel', 'portal.list.stateLabel']) {
        const links = `[role="group"][aria-label="${t(group)}"] a`;
        expect(await edge(`${links}[aria-current]`), t(group)).not.toBe(
          await edge(`${links}:not([aria-current])`),
        );
      }
      expect(await edge('header .hd-portal-link[aria-current]'), 'My tickets').not.toBe(
        await edge('header .hd-lang'),
      );
    });
  });
}

/**
 * The states with a refused field, the field focus lands on, and how many fields
 * are refused. The sign-in form keeps focus on the heading (the artboard's
 * note) and its error is an alert.
 */
const ERROR_STATES = [
  ['sign in, malformed address', 'hd-h1', 1],
  ['ticket, empty reply', 'hd-reply-text', 1],
  ['ticket, refused file', 'hd-reply-files', 1],
  ['new ticket, errors', 'hd-nt-department', 3],
] as const;

for (const [name, focused, count] of ERROR_STATES) {
  test(`${name}: every refused field names its error, which is an alert`, async ({
    page,
    pageLocale,
  }) => {
    const state = STATES.find((candidate) => candidate.name === name) as State;
    await reach(page, pageLocale, state);

    const fields = page.locator('[aria-invalid="true"]');
    await expect(fields).toHaveCount(count);
    for (const field of await fields.all()) {
      const described = (await field.getAttribute('aria-describedby'))?.split(' ') ?? [];
      const alerts = page.locator(
        described.map((id) => `[id="${id}"][role="alert"]`).join(', ') || 'none',
      );
      await expect(alerts).toHaveCount(1);
      await expect(alerts).not.toBeEmpty();
      await expect(field).toHaveAccessibleName(/\S/);
    }
    await expect(page.locator(`#${focused}`)).toBeFocused();
  });
}

test('the limit warning, the company notice and the rating’s thanks are announced', async ({
  page,
  pageLocale,
}) => {
  const t = strings(pageLocale);
  const world = a11yWorld(pageLocale);
  const state = (name: string) => STATES.find((candidate) => candidate.name === name) as State;

  await reach(page, pageLocale, state('sign in, too many links'));
  await expect(page.getByRole('alert')).toHaveText(t('portal.signIn.tooMany'));
  await reach(page, pageLocale, state('list, Mine'));
  await expect(page.getByRole('status')).toContainText(world.company);
  await reach(page, pageLocale, state('solved ticket, rated'));
  await expect(page.getByRole('status')).toHaveText(t('portal.ticket.rating.thanks', { n: '4' }));
});

/**
 * Every place the text is written out (the innermost element holding it), and
 * what is wrong with each: it has to be isolated from the text around it
 * (`<bdi>`, or an element with its own `dir`) and run its own way.
 */
function readIsolated(page: Page, text: string, direction: 'ltr' | 'rtl') {
  return page.evaluate(
    ([wanted, expected]) => {
      const holds = (element: Element) => (element.textContent ?? '').includes(wanted as string);
      const places = [...document.querySelectorAll('main *, header *')].filter(
        (element) => holds(element) && ![...element.children].some(holds),
      );
      const wrong: string[] = [];
      for (const place of places) {
        const where = `"${wanted}" in <${place.tagName.toLowerCase()}${place.className ? ` class="${place.className}"` : ''}>`;
        const isolate = place.closest('bdi, [dir]:not(html)');
        if (isolate === null) {
          wrong.push(`${where} is not isolated`);
        } else if (getComputedStyle(place).direction !== expected) {
          wrong.push(`${where} does not run ${expected}`);
        }
      }
      return { found: places.length, wrong };
    },
    [text, direction],
  );
}

test('what other people typed is isolated and runs its own way, in the other script’s page', async ({
  page,
  pageLocale,
}) => {
  const world = a11yWorld(pageLocale);
  const foreign = pageLocale === 'en' ? 'rtl' : 'ltr';
  const reads: readonly (readonly [string, readonly (readonly [string, 'ltr' | 'rtl'])[]])[] = [
    [
      'list, Company',
      [
        [world.waiting, foreign],
        [world.coworkers, foreign],
        [world.coworker, foreign],
        [world.company, foreign],
        [world.waitingRef, 'ltr'],
      ],
    ],
    ['list, Mine', [[world.company, foreign]]],
    [
      'ticket, waiting for the customer',
      [
        [world.waiting, foreign],
        [world.message, foreign],
        [world.file, 'ltr'],
        [world.waitingRef, 'ltr'],
      ],
    ],
    [
      'ticket, a coworker’s',
      [
        [world.coworkers, foreign],
        [world.coworker, foreign],
      ],
    ],
    [
      'new ticket',
      [
        [world.closedRef, 'ltr'],
        [world.company, foreign],
        [world.email, 'ltr'],
      ],
    ],
    ['header menu open', [[world.email, 'ltr']]],
  ];
  const found: string[] = [];

  for (const [name, texts] of reads) {
    await reach(page, pageLocale, STATES.find((candidate) => candidate.name === name) as State);
    for (const [text, direction] of texts) {
      const reading = await readIsolated(page, text, direction);
      expect(reading.found, `${name}: "${text}" is on the page`).toBeGreaterThan(0);
      found.push(...reading.wrong.map((line) => `${name}: ${line}`));
    }
  }

  expect(found).toEqual([]);
});

test('a subject in the other script starts at the same edge as its reference', async ({
  page,
  pageLocale,
}) => {
  await reach(
    page,
    pageLocale,
    STATES.find((candidate) => candidate.name === 'list, Company') as State,
  );
  const world = a11yWorld(pageLocale);
  const row = page.getByRole('link').filter({ hasText: world.waitingRef });

  const edges = await row.evaluate(
    (link, [subject, reference]) =>
      [subject, reference].map((text) => {
        const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (walker.currentNode.textContent === text) {
            const range = document.createRange();
            range.selectNodeContents(walker.currentNode);
            const box = range.getBoundingClientRect();
            return document.documentElement.dir === 'rtl' ? box.right : box.left;
          }
        }
        throw new Error(`"${text}" is not in the row`);
      }),
    [world.waiting, world.waitingRef] as const,
  );

  expect(Math.abs((edges[0] as number) - (edges[1] as number))).toBeLessThan(2);
});
