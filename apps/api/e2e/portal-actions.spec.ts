import AxeBuilder from '@axe-core/playwright';
import { createI18n } from '@helpdock/i18n';
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { HELP_CENTER_PORTAL_URL } from './fixtures.ts';
import { leadFor, writerFor, writerTickets } from './portal-fixtures.ts';

/**
 * The customer's writes in the portal (M21-04; artboard `HelpCenter/Portal-Ticket`)
 * in a real browser, in both languages, over the Playwright server's in-memory
 * store: reply with a file, the empty-reply error, Mark as solved and the rating,
 * reply to reopen, the closed card and "New ticket about this", the new-ticket
 * form and its errors, and a coworker's ticket. Every state goes through axe.
 * What the writes do against Postgres is `portal-actions.integration.test.ts`.
 *
 * The tests run serially and change their tickets, so each language has its own.
 */

const BRAND = '0192c3f0-1a2b-7c3d-8e4f-0000000000b1';
const BASE = `/hc/${BRAND}`;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const test = base.extend<{ pageLocale: 'en' | 'ar' }>({
  pageLocale: ['en', { option: true }],
});

test.use({ reducedMotion: 'reduce', baseURL: HELP_CENTER_PORTAL_URL });
test.describe.configure({ mode: 'serial' });

const strings = (locale: 'en' | 'ar') => {
  const t = createI18n({ lng: locale }).getFixedT(locale, 'hcSite');
  return (key: string, options?: Record<string, unknown>): string =>
    (t as unknown as (key: string, options?: Record<string, unknown>) => string)(key, options);
};

async function violations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return result.violations.map(
    (violation) => `${violation.id} (${violation.nodes.length}): ${violation.help}`,
  );
}

let session: Awaited<ReturnType<BrowserContext['cookies']>> = [];

const signIn = async (page: Page, locale: 'en' | 'ar', email: string): Promise<void> => {
  const t = strings(locale);
  await page.goto(`${BASE}/sign-in?lang=${locale}`);
  await page.getByLabel(t('portal.signIn.email')).fill(email);
  await page.getByRole('button', { name: t('portal.signIn.submit') }).click();
  await expect(page.getByRole('heading', { level: 1, name: t('portal.sent.title') })).toBeVisible();
  const response = await page.request.get(`/__e2e/link?email=${encodeURIComponent(email)}`);
  const link = new URL(((await response.json()) as { url: string }).url);
  await page.goto(`${link.pathname}${link.search}`);
  await page.getByRole('button', { name: t('portal.confirm.submit') }).click();
  await expect(page).toHaveURL(/\/tickets/);
};

test.beforeAll(async ({ browser, pageLocale }) => {
  const context = await browser.newContext({ baseURL: HELP_CENTER_PORTAL_URL });
  const page = await context.newPage();
  await signIn(page, pageLocale, writerFor(pageLocale));
  session = await context.cookies();
  await context.close();
});

test.beforeEach(async ({ context }) => {
  await context.addCookies(session);
});

const open = (page: Page, locale: 'en' | 'ar', reference: string) =>
  page.goto(`${BASE}/tickets/${reference}?lang=${locale}`);

test('refuses an empty reply, then sends one with a file and lands on it', async ({
  page,
  pageLocale,
}) => {
  const t = strings(pageLocale);
  await open(page, pageLocale, writerTickets(pageLocale).open.reference);
  const send = page.getByRole('button', { name: t('portal.ticket.reply.send') });
  const message = page.getByRole('textbox', { name: t('portal.ticket.reply.label') });
  expect(await violations(page)).toEqual([]);

  await send.click();
  await expect(page.getByRole('alert')).toContainText(t('portal.ticket.reply.errorRequired'));
  await expect(message).toHaveAttribute('aria-invalid', 'true');
  await expect(message).toBeFocused();
  expect(await violations(page)).toEqual([]);

  await message.fill('The box was crushed on one side.');
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'box.png', mimeType: 'image/png', buffer: PNG });
  await send.click();

  await expect(page).toHaveURL(/#m-/);
  const sent = page.getByRole('article').last();
  await expect(sent).toContainText('The box was crushed on one side.');
  await expect(sent.getByRole('link', { name: 'box.png' })).toBeVisible();
  await expect(sent).toBeFocused();
  await expect(message).toHaveValue('');
  expect(await violations(page)).toEqual([]);
});

test('marks a ticket solved, rates it, and reopens it by replying', async ({
  page,
  pageLocale,
}) => {
  const t = strings(pageLocale);
  await open(page, pageLocale, writerTickets(pageLocale).open.reference);
  await page.getByRole('button', { name: t('portal.ticket.solve.button') }).click();

  await expect(
    page.getByRole('heading', { level: 2, name: t('portal.ticket.solved.title') }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText(t('portal.status.solved'));
  expect(await violations(page)).toEqual([]);

  await page.getByRole('button', { name: t('portal.ticket.rating.star', { n: '4' }) }).click();
  await expect(page.getByRole('status')).toContainText(
    t('portal.ticket.rating.thanks', { n: '4' }),
  );
  expect(await violations(page)).toEqual([]);

  await page.locator('summary', { hasText: t('portal.ticket.solved.reply') }).click();
  await page
    .getByRole('textbox', { name: t('portal.ticket.reply.label') })
    .fill('It happened again today.');
  await page.getByRole('button', { name: t('portal.ticket.reply.send') }).click();

  await expect(page.getByRole('article').last()).toContainText('It happened again today.');
  await expect(page.getByRole('button', { name: t('portal.ticket.solve.button') })).toBeVisible();
});

test('offers a new ticket about one closed too long ago, and links it', async ({
  page,
  pageLocale,
}) => {
  const t = strings(pageLocale);
  const { reference } = writerTickets(pageLocale).closed;
  await open(page, pageLocale, reference);
  await expect(
    page.getByRole('heading', { level: 2, name: t('portal.ticket.closed.title') }),
  ).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  await page.getByRole('link', { name: t('portal.ticket.closed.new') }).click();
  await expect(page.getByRole('main')).toContainText(t('portal.newTicket.about', { reference }));

  await page.getByRole('button', { name: t('portal.newTicket.send') }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  for (const key of ['errorDepartment', 'errorSubject', 'errorMessage']) {
    await expect(page.getByRole('main')).toContainText(t(`portal.newTicket.${key}`));
  }
  expect(await violations(page)).toEqual([]);

  await page.getByLabel(t('portal.newTicket.department')).selectOption({ index: 1 });
  await page.getByLabel(t('portal.newTicket.subject')).fill('Warranty question again');
  await page.getByLabel(t('portal.newTicket.message')).fill('The same part failed.');
  await page.getByRole('checkbox', { name: t('portal.newTicket.private') }).check();
  await page.getByRole('button', { name: t('portal.newTicket.send') }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Warranty question again' }),
  ).toBeVisible();
  await expect(page.getByRole('article')).toContainText('The same part failed.');
});

test('opens the new-ticket form from the list', async ({ page, pageLocale }) => {
  const t = strings(pageLocale);
  await page.goto(`${BASE}/tickets?lang=${pageLocale}`);
  await page.getByRole('link', { name: t('portal.list.newTicket') }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: t('portal.newTicket.title') }),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.getByRole('link', { name: t('portal.newTicket.cancel') }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/tickets\\?lang=${pageLocale}`));
});

test('lets a coworker reply, without Mark as solved', async ({ page, pageLocale }) => {
  const t = strings(pageLocale);
  await open(page, pageLocale, writerTickets(pageLocale).coworker.reference);
  await expect(page.getByRole('main')).toContainText(
    t('portal.ticket.reply.coworkerNote', { name: 'Omar Saleh', first: 'Omar' }),
  );
  await expect(page.getByRole('button', { name: t('portal.ticket.solve.button') })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  await page
    .getByRole('textbox', { name: t('portal.ticket.reply.label') })
    .fill('I can take the delivery on Tuesday.');
  await page.getByRole('button', { name: t('portal.ticket.reply.send') }).click();
  await expect(page.getByRole('article').last()).toContainText(
    'I can take the delivery on Tuesday.',
  );
});

test('lets a manager reply on a coworker’s ticket under "managers"', async ({
  page,
  context,
  pageLocale,
}) => {
  const t = strings(pageLocale);
  await context.clearCookies();
  await signIn(page, pageLocale, leadFor(pageLocale));
  await open(page, pageLocale, writerTickets(pageLocale).team.reference);
  await expect(page.getByRole('main')).toContainText(
    t('portal.ticket.reply.coworkerNote', { name: 'Omar Saleh', first: 'Omar' }),
  );
  await expect(page.getByRole('button', { name: t('portal.ticket.solve.button') })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  await page
    .getByRole('textbox', { name: t('portal.ticket.reply.label') })
    .fill('Book the visit for Sunday morning.');
  await page.getByRole('button', { name: t('portal.ticket.reply.send') }).click();
  await expect(page.getByRole('article').last()).toContainText(
    'Book the visit for Sunday morning.',
  );
});
