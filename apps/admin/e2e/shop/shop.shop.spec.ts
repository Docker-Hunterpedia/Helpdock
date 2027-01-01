import { readFileSync } from 'node:fs';
import type { Locale } from '@helpdock/i18n';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { openAdmin, signInAsAdmin } from '../api/admin-session.js';
import { strings } from '../strings.js';
import { HELPDOCK, MAIL_API, type ShopHelpdock, startHelpdock } from './install.js';
import { ARABIC_QUESTION, type FakeModelServer, startFakeModel } from './model.js';

/**
 * A WooCommerce shop with the Helpdock plugin, connected to Helpdock as its
 * owner does it: the key approved on the shop, the plugin set up on the
 * WordPress settings page. Then its customers ask about their orders in the
 * widget: two on one browser in English, one in Arabic, and a signed-out one
 * who proves an address with the emailed code. Last, an agent opens a ticket.
 */

const SHOP = 'https://127.0.0.1:8443';
const PASSWORD = 'helpdock-test-only';
const QUESTION = 'Where is my order?';
const t = strings('en');

interface Order {
  readonly number: string;
  readonly item: string;
}
const seed = (): Record<'sara' | 'omar' | 'layla', Order> =>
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
  // WordPress moves the focus to the name shortly after the page loads, and
  // would take a password being typed with it.
  await expect(page.locator('#user_login')).toBeFocused();
  await page.locator('#user_login').fill(login);
  await page.locator('#user_pass').fill(PASSWORD);
  await expect(page.locator('#user_login')).toHaveValue(login);
  await expect(page.locator('#user_pass')).toHaveValue(PASSWORD);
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
  // The plugin signs the WordPress user id, which is WooCommerce's customer id.
  await dialog
    .getByRole('switch', { name: t('connections:settings.woocommerce.signedIn') })
    .check();
  await dialog.getByRole('button', { name: t('connections:settings.setup.connect') }).click();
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
const openChat = async (page: Page, locale: Locale = 'en') => {
  const words = strings(locale);
  await page.goto(`${SHOP}/`);
  await page.getByRole('button', { name: words('widget:launcher.open') }).click();
  const chat = page.getByRole('region', { name: words('widget:window.label') });
  const log = chat.getByRole('log', { name: words('widget:thread.label') });
  const message = chat.getByRole('textbox', { name: words('widget:composer.label') });
  await expect(message).toBeVisible();
  return { chat, log, message };
};

/** Asks, and answers the id of the conversation the question started. */
const ask = async (page: Page, locale: Locale = 'en'): Promise<string> => {
  const { chat, message } = await openChat(page, locale);
  await message.fill(locale === 'ar' ? ARABIC_QUESTION : QUESTION);
  const started = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith('/conversations'),
  );
  await chat.getByRole('button', { name: strings(locale)('widget:composer.send') }).click();
  return ((await (await started).json()) as { conversation: { id: string } }).conversation.id;
};

const threadOf = (page: Page, locale: Locale = 'en') =>
  page.getByRole('log', { name: strings(locale)('widget:thread.label') });

/** The one code the mail catcher holds for this address, once it has arrived. */
const emailedCode = async (address: string): Promise<string> => {
  const caught = async <T>(path: string): Promise<T> =>
    (await fetch(`${MAIL_API}/api/v1/${path}`)).json() as Promise<T>;
  let id: string | undefined;
  await expect
    .poll(async () => {
      const { messages } = await caught<{
        messages: { ID: string; To: { Address: string }[] }[];
      }>('messages');
      id = messages.find((message) => message.To.some((to) => to.Address === address))?.ID;
      return id;
    })
    .toBeDefined();
  const { Text } = await caught<{ Text: string }>(`message/${String(id)}`);
  const code = /^\d{6}$/m.exec(Text)?.[0];
  if (code === undefined) {
    throw new Error('The email holds no code');
  }
  return code;
};

test('customers of a shop ask about their orders, and an agent sees the same', async ({
  browser,
}) => {
  const { sara, omar, layla } = seed();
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

  await test.step('a customer of the Arabic site is answered in Arabic', async () => {
    const asked = model.prompts.length;
    const arabic = await newPage(browser, SHOP);
    await arabic.context().addCookies([{ name: 'helpdock_e2e_lang', value: 'ar', url: SHOP }]);
    await signInToShop(arabic, 'layla');
    await ask(arabic, 'ar');
    await expect(arabic.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(arabic.locator('helpdock-widget')).toHaveAttribute('lang', 'ar');
    await expect(arabic.locator('helpdock-widget')).toHaveAttribute('dir', 'rtl');
    const thread = threadOf(arabic, 'ar');
    // The status is the shop's own name for it.
    await expect(thread).toContainText(`طلبك #${layla.number} حالته: جاهز للاستلام`);
    await expect(thread).not.toContainText(`#${sara.number}`);
    await expect(thread).not.toContainText(`#${omar.number}`);
    const sent = model.prompts.slice(asked).join();
    expect(sent).toContain(layla.item);
    expect(sent).not.toContain(sara.item);
    expect(sent).not.toContain(omar.item);
    await arabic.context().close();
  });

  await test.step('a signed-out visitor proves an address with the emailed code', async () => {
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

    const thread = threadOf(shopper);
    await thread
      .getByRole('textbox', { name: t('widget:emailStep.emailLabel') })
      .fill('sara@example.com');
    await thread.getByRole('button', { name: t('widget:emailStep.send') }).click();
    const code = await emailedCode('sara@example.com');
    const codeField = thread.getByRole('textbox', { name: t('widget:emailStep.codeLabel') });
    const confirm = thread.getByRole('button', { name: t('widget:emailStep.confirm') });

    // A wrong code reveals nothing: no record is read into a prompt or shown.
    await codeField.fill(String((Number(code) + 1) % 1_000_000).padStart(6, '0'));
    await confirm.click();
    await expect(thread).toContainText(t('widget:emailStep.wrong', { count: 4 }));
    await expect(thread).not.toContainText(`#${sara.number}`);
    expect(model.prompts.slice(asked).join()).not.toContain(sara.item);

    await codeField.fill(code);
    await confirm.click();
    await expect(thread).toContainText(`Your order #${sara.number} is Processing`);
    await expect(thread).not.toContainText(`#${omar.number}`);
    await expect(thread).not.toContainText(`#${layla.number}`);
    const proven = model.prompts.slice(asked).join();
    expect(proven).toContain(sara.item);
    expect(proven).not.toContain(omar.item);
    expect(proven).not.toContain(layla.item);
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
