import { readFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { openAdmin, signInAsAdmin } from '../api/admin-session.js';
import { strings } from '../strings.js';
import { HELPDOCK, type ShopHelpdock, startHelpdock } from './install.js';
import { type FakeModelServer, startFakeModel } from './model.js';

/**
 * A WooCommerce shop with the Helpdock plugin, connected to Helpdock as its
 * owner does it: the key approved on the shop, the plugin set up on the
 * WordPress settings page. Then its customers ask about their orders in the
 * widget, on one browser, and an agent opens the ticket.
 */

const SHOP = 'https://127.0.0.1:8443';
const PASSWORD = 'helpdock-test-only';
const QUESTION = 'Where is my order?';
const t = strings('en');

interface Order {
  readonly number: string;
  readonly item: string;
}
const seed = (): Record<'sara' | 'omar', Order> =>
  JSON.parse(readFileSync(process.env.HELPDOCK_SHOP_SEED ?? '', 'utf8'));

let helpdock: ShopHelpdock;
let model: FakeModelServer;

test.beforeAll(async () => {
  model = await startFakeModel();
  helpdock = await startHelpdock();
});

test.afterAll(async () => {
  await helpdock?.stop();
  await model?.close();
});

const newPage = async (browser: Browser, baseURL: string): Promise<Page> =>
  (await browser.newContext({ baseURL, ignoreHTTPSErrors: true, locale: 'en-GB' })).newPage();

/** The admin api as the signed-in page, from inside it. */
const adminApi = (page: Page, method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown) =>
  page.evaluate(
    async ([verb, url, body]) => {
      const { accessToken } = await (await fetch('/api/auth/refresh', { method: 'POST' })).json();
      const response = await fetch(url as string, {
        method: verb as string,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === null ? {} : { 'content-type': 'application/json' }),
        },
        body: body === null ? null : (body as string),
      });
      if (!response.ok) {
        throw new Error(`${verb} ${url}: ${response.status} ${await response.text()}`);
      }
      return response.json().catch(() => null);
    },
    [method, path, data === undefined ? null : JSON.stringify(data)],
  );

/** The model, and the widget on the shop's origin with signed identity on. */
const setUpBrand = async (admin: Page): Promise<string> => {
  const brand = `/api/brands/${helpdock.brandId}`;
  await adminApi(admin, 'PUT', '/api/install/ai/providers/local', {
    kind: 'openai-compatible',
    label: 'Local',
    baseUrl: model.baseUrl,
    auth: { type: 'none' },
  });
  await adminApi(admin, 'PUT', '/api/install/ai/default-model', {
    providerId: 'local',
    modelId: 'fake-model',
  });
  await adminApi(admin, 'PUT', `${brand}/widget/access`, {
    allowedOrigins: [SHOP],
    captchaEnabled: false,
    captchaProvider: 'turnstile',
    captchaSiteKey: '',
  });
  const { secret } = (await adminApi(admin, 'POST', `${brand}/widget/signing-secret`)) as {
    secret: string;
  };
  await adminApi(admin, 'PUT', `${brand}/widget/signed-identity`, {
    enabled: true,
    seesAllChannels: false,
  });
  const on = { enabled: true, threshold: 0.7 };
  await adminApi(admin, 'PUT', `${brand}/ai/modes`, {
    agentAssist: false,
    keepAssistAfterHardStop: true,
    autoReply: { widget: on, email: on, telegram: on },
    handoffMessage: { en: '', ar: '' },
    aiCountsAsFirstResponse: true,
  });
  return secret;
};

const signInToShop = async (page: Page, login: string): Promise<void> => {
  await page.goto(`${SHOP}/wp-login.php`);
  await page.locator('#user_login').fill(login);
  await page.locator('#user_pass').fill(PASSWORD);
  await page.locator('#wp-submit').click();
  await page.waitForURL((url) => !url.pathname.endsWith('wp-login.php'));
};

const signOutOfShop = async (page: Page): Promise<void> => {
  await page.goto(`${SHOP}/wp-login.php?action=logout`);
  await page.getByRole('link', { name: 'log out' }).click();
  await page.waitForURL((url) => url.search.includes('loggedout') || url.pathname === '/');
};

/** WooCommerce's approval, on its own page, the key posted back to Helpdock. */
const connectShop = async (admin: Page): Promise<void> => {
  await admin.goto('/settings/brand/connections');
  await admin.getByRole('button', { name: t('connections:settings.add') }).click();
  await admin.getByRole('button', { name: t('connections:settings.choose.continue') }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByLabel(t('connections:settings.woocommerce.address')).fill(SHOP);
  const opened = admin.context().waitForEvent('page');
  await dialog
    .getByRole('button', { name: t('connections:settings.woocommerce.continue') })
    .click();
  const approval = await opened;
  await approval.locator('a.wc-auth-approve').click();
  await approval.waitForURL((url) => url.host === 'helpdock.test');
  await approval.close();

  await dialog.getByRole('switch', { name: t('connections:settings.shop.useOrders') }).check();
  await dialog.getByRole('button', { name: t('connections:settings.setup.connect') }).click();
  await expect(admin.getByRole('dialog')).toHaveCount(0);

  // The plugin signs the WordPress user id, which is WooCommerce's customer id.
  await admin.getByRole('table').getByRole('button').last().click();
  await admin.getByRole('menuitem', { name: t('connections:settings.menu.edit') }).click();
  const edit = admin.getByRole('dialog');
  await edit.getByLabel(t('connections:settings.edit.externalId')).check();
  await edit.getByRole('button', { name: t('connections:settings.edit.save') }).click();
  await expect(admin.getByRole('dialog')).toHaveCount(0);
};

const setUpPlugin = async (owner: Page, secret: string): Promise<void> => {
  await owner.goto(`${SHOP}/wp-admin/admin.php?page=helpdock`);
  await owner.locator('#helpdock-address').fill(HELPDOCK);
  await owner.locator('#helpdock-key').fill(helpdock.brandId);
  await owner.locator('#helpdock-secret').fill(secret);
  await owner.getByRole('button', { name: 'Save changes' }).click();
  await expect(owner.getByText('Connected to Helpdock. The chat is on your site.')).toBeVisible();
};

/** Loads the shop and opens the chat; its thread is what the customer sees. */
const openChat = async (page: Page) => {
  await page.goto(`${SHOP}/`);
  await page.getByRole('button', { name: t('widget:launcher.open') }).click();
  const chat = page.getByRole('region', { name: t('widget:window.label') });
  const log = chat.getByRole('log', { name: t('widget:thread.label') });
  const message = chat.getByRole('textbox', { name: t('widget:composer.label') });
  await expect(message).toBeVisible();
  return { chat, log, message };
};

/** Asks, and answers the id of the conversation the question started. */
const ask = async (page: Page): Promise<string> => {
  const { chat, message } = await openChat(page);
  await message.fill(QUESTION);
  const started = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith('/conversations'),
  );
  await chat.getByRole('button', { name: t('widget:composer.send') }).click();
  return ((await (await started).json()) as { conversation: { id: string } }).conversation.id;
};

const threadOf = (page: Page) => page.getByRole('log', { name: t('widget:thread.label') });

test('customers of a shop ask about their orders, and an agent sees the same', async ({
  browser,
}) => {
  const { sara, omar } = seed();
  const admin = await newPage(browser, HELPDOCK);
  const shopper = await newPage(browser, SHOP);
  await signInAsAdmin(admin);
  await openAdmin(admin);
  const secret = await setUpBrand(admin);
  // The same browser as Helpdock's admin, as for an owner who has both open.
  await signInToShop(admin, 'admin');
  await admin.goto(`${HELPDOCK}/`);
  await connectShop(admin);
  await setUpPlugin(admin, secret);

  let ticketId = '';
  await test.step('a signed-in customer is answered from their own order', async () => {
    await signInToShop(shopper, 'sara');
    ticketId = await ask(shopper);
    await expect(threadOf(shopper)).toContainText(`Your order #${sara.number} is`);
    expect(model.prompts.at(-1)).toContain(sara.item);
    expect(model.prompts.at(-1)).not.toContain(omar.item);
  });

  await test.step('after sign-out the browser shows nothing of it', async () => {
    // The widget's key to this browser's conversations.
    const visitorKey = () =>
      shopper.evaluate(
        (brand) => window.localStorage.getItem(`helpdock:${brand}:visitor`),
        helpdock.brandId,
      );
    const saras = await visitorKey();
    expect(saras).not.toBeNull();
    await signOutOfShop(shopper);
    const { log } = await openChat(shopper);
    expect(await visitorKey()).not.toBe(saras);
    await expect(log).not.toContainText(`#${sara.number}`);
    await expect(log.getByText(QUESTION)).toHaveCount(0);
  });

  await test.step('the next customer sees only their own', async () => {
    const asked = model.prompts.length;
    await signInToShop(shopper, 'omar');
    await ask(shopper);
    await expect(threadOf(shopper)).toContainText(`Your order #${omar.number} is`);
    await expect(threadOf(shopper)).not.toContainText(`#${sara.number}`);
    expect(model.prompts.slice(asked).join()).not.toContain(sara.item);
  });

  await test.step('a signed-out visitor is offered the emailed code', async () => {
    await signOutOfShop(shopper);
    const asked = model.prompts.length;
    await ask(shopper);
    await expect(
      shopper.getByRole('textbox', { name: t('widget:emailStep.emailLabel') }),
    ).toBeVisible();
    await expect(threadOf(shopper)).not.toContainText(`#${omar.number}`);
    const sent = model.prompts.slice(asked).join();
    expect(sent).not.toContain(sara.item);
    expect(sent).not.toContain(omar.item);
  });

  await test.step('an agent sees the same order on the ticket', async () => {
    // Wide enough for the details panel, where the card is.
    await admin.setViewportSize({ width: 1600, height: 900 });
    await admin.goto(`${HELPDOCK}/tickets/${ticketId}`);
    await expect(admin.getByRole('list', { name: t('tickets:thread.label') })).toContainText(
      `Your order #${sara.number} is`,
    );
    const card = admin.getByRole('region', { name: t('connections:card.orders') });
    await expect(card).toContainText(`#${sara.number}`);
    await expect(card).toContainText(sara.item);
    await expect(card).not.toContainText(omar.item);
    // Both the signed address and the signed id are proven.
    await expect(card).not.toContainText('has not proved');
  });
});
