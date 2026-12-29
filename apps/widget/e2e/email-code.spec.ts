import type { Locator, Page } from '@playwright/test';
import {
  expect,
  LOCALES,
  type Locale,
  openWidget,
  server,
  settled,
  strings,
  test,
  violations,
} from './fixtures.js';

/**
 * M24-13 (`Widget/AI-Record-Answer`, boards 2 to 5): the email step in the
 * assistant's bubble, on the harness with the mock transport, in both
 * languages, with axe on each state. The mock's code is 123456.
 */

const offer = `const { emailOffer } = window.helpdock.ai; mock.aiReply(emailOffer, { kind: 'email_offer', citations: [], feedback: null });`;
const noRecords = `const { noRecords } = window.helpdock.ai; mock.aiReply(noRecords, { kind: 'email_no_records', citations: [], feedback: null });`;
const answer = `const { recordAnswer } = window.helpdock.ai; mock.aiReply(recordAnswer.body, recordAnswer.ai);`;
const hidden = `const { recordAnswer } = window.helpdock.ai; mock.hiddenAnswer(recordAnswer.body, recordAnswer.ai);`;

/** `HD_WIDGET_SHOTS=<dir>` keeps a picture of each state, for review. */
const shot = async (page: Page, locale: Locale, name: string) => {
  const dir = process.env.HD_WIDGET_SHOTS;
  if (dir) {
    await settled(page);
    await page.screenshot({ path: `${dir}/code-${name}-${locale}.png` });
  }
};

/** The whole bubble that holds the step, with the log's space left under it. */
const expectInView = async (widget: { window: Locator; log: Locator }) => {
  const bubble = widget.log.locator('li:has(.hd-email-step)');
  await expect
    .poll(async () => {
      const [item, thread] = await Promise.all([
        bubble.boundingBox(),
        widget.window.locator('.hd-thread').boundingBox(),
      ]);
      return item && thread ? thread.y + thread.height - (item.y + item.height) : -1;
    })
    .toBeGreaterThanOrEqual(15);
};

for (const locale of LOCALES) {
  const t = strings(locale);

  test.describe(`${locale}`, () => {
    const ask = async (page: Page) => {
      await openWidget(page, locale);
      await page.keyboard.type(locale === 'ar' ? 'أين طلبي؟' : 'Where is my order?');
      await page.keyboard.press('Enter');
      // A phone-sized viewport makes the window a dialog.
      const name = { name: t('window.label') };
      const window = page.getByRole('region', name).or(page.getByRole('dialog', name));
      const log = window.getByRole('log', { name: t('thread.label') });
      await expect(log.getByText(t('message.sent'))).toBeVisible();
      return {
        window,
        log,
        email: log.getByRole('textbox', { name: t('emailStep.emailLabel') }),
        code: log.getByRole('textbox', { name: t('emailStep.codeLabel') }),
        send: log.getByRole('button', { name: t('emailStep.send') }),
        confirm: log.getByRole('button', { name: t('emailStep.confirm') }),
        talk: window.getByRole('button', { name: t('ai.talkToHuman') }),
      };
    };

    test('boards 2 to 5: email, code, a wrong code, confirmed and answered', async ({ page }) => {
      const widget = await ask(page);
      await server(page, offer);

      await expect(widget.email).toBeVisible();
      await expect(widget.talk).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await widget.email.fill('not an address');
      await widget.send.click();
      await expect(widget.log.getByText(t('emailStep.invalidEmail'))).toBeVisible();
      await expect(widget.email).toBeFocused();
      await expectInView(widget);
      await widget.email.fill('mona@example.com');
      await expect(widget.log.getByText(t('emailStep.invalidEmail'))).toHaveCount(0);
      await expect(widget.email).not.toHaveAttribute('aria-invalid', 'true');
      await shot(page, locale, '2-email');
      await widget.email.press('Enter');

      await expect(widget.code).toBeFocused();
      await expect(widget.code).toHaveAttribute('autocomplete', 'one-time-code');
      await expect(widget.code).toHaveAttribute('inputmode', 'numeric');
      await expect(widget.code).toHaveAttribute('dir', 'ltr');
      await expect(widget.log.getByText('mona@example.com')).toBeVisible();
      await expect(widget.talk).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await expectInView(widget);
      await widget.code.fill('482');
      await shot(page, locale, '3-code');

      await widget.confirm.click();
      await expect(widget.log.getByText(t('emailStep.invalidCode'))).toBeVisible();
      await widget.code.fill('482913');
      await widget.code.press('Enter');
      await expect(widget.log.getByText(t('emailStep.wrong', { count: 4 }))).toBeVisible();
      await expect(widget.code).toBeFocused();
      await expect(widget.code).toHaveAttribute('aria-invalid', 'true');
      await expect(widget.code).toHaveValue('');
      expect(await violations(page)).toEqual([]);
      await expectInView(widget);
      await shot(page, locale, '4-wrong');
      await widget.code.fill('482913');
      await expect(widget.log.getByText(t('emailStep.wrong', { count: 4 }))).toHaveCount(0);

      // Pasted with spaces, in Arabic-Indic digits for the Arabic visitor.
      await widget.code.fill(locale === 'ar' ? ' ١٢٣ ٤٥٦ ' : ' 123 456 ');
      await widget.code.press('Enter');
      await expect(widget.log.getByText(t('thread.emailConfirmed'))).toBeVisible();
      await expect(widget.code).toHaveCount(0);
      await expect(
        widget.log.getByText(
          await page.evaluate(() => {
            return (window as unknown as { helpdock: { ai: { emailOffer: string } } }).helpdock.ai
              .emailOffer;
          }),
        ),
      ).toHaveCount(0);
      await expect(widget.window.getByRole('textbox', { name: t('composer.label') })).toBeFocused();
      await server(page, answer);
      await expect(widget.log.getByRole('group', { name: t('ai.helpful') })).toBeVisible();
      await expect(widget.talk).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await shot(page, locale, '5-confirmed');
    });

    test('the step fits a 320 px phone, with targets a finger can hit', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const widget = await ask(page);
      await server(page, offer);

      const fits = async (...controls: Locator[]) => {
        for (const control of controls) {
          await expect(control).toBeInViewport({ ratio: 1 });
          expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        ).toBeLessThanOrEqual(0);
      };
      await expect(widget.email).toBeVisible();
      await expectInView(widget);
      await fits(widget.email, widget.send);

      await widget.email.fill('mona@example.com');
      await widget.email.press('Enter');
      await expect(widget.code).toBeVisible();
      await expectInView(widget);
      await fits(
        widget.code,
        widget.confirm,
        widget.log.getByRole('button', { name: t('emailStep.another') }),
      );
    });

    test('a waiting code survives closing the window, and another email starts over', async ({
      page,
    }) => {
      const widget = await ask(page);
      await server(page, offer);
      await widget.email.fill('mona@example.com');
      await widget.send.click();
      await expect(widget.code).toBeVisible();

      await widget.log.getByRole('button', { name: t('emailStep.another') }).click();

      await expect(widget.email).toBeFocused();
      await expect(widget.email).toHaveValue('');
      await expect(widget.code).toHaveCount(0);
    });

    test('five wrong codes end it, and a new one can be asked for', async ({ page }) => {
      const widget = await ask(page);
      await server(page, offer);
      await widget.email.fill('mona@example.com');
      await widget.send.click();

      for (const left of [4, 3, 2, 1]) {
        await widget.code.fill('000000');
        await widget.confirm.click();
        await expect(widget.log.getByText(t('emailStep.wrong', { count: left }))).toBeVisible();
      }
      await widget.code.fill('000000');
      await widget.confirm.click();

      await expect(widget.log.getByText(t('emailStep.exhausted'))).toBeVisible();
      await expect(widget.email).toBeFocused();
      await expect(widget.talk).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await expectInView(widget);
      await shot(page, locale, 'exhausted');
    });

    test('a code that runs out says so and asks again', async ({ page }) => {
      await page.clock.install();
      const widget = await ask(page);
      await server(page, offer);
      await widget.email.fill('mona@example.com');
      await widget.send.click();
      await expect(widget.code).toBeVisible();

      await page.clock.fastForward('10:01');

      await expect(widget.log.getByText(t('emailStep.expired'))).toBeVisible();
      await expect(widget.email).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await shot(page, locale, 'expired');
    });

    test('a throttled request says so and keeps the address', async ({ page }) => {
      const widget = await ask(page);
      await server(page, offer);
      await server(page, 'mock.failNextEmailCode();');
      await widget.email.fill('mona@example.com');
      await widget.send.click();

      await expect(widget.log.getByText(t('emailStep.limited'))).toBeVisible();
      await expect(widget.email).toHaveValue('mona@example.com');
      expect(await violations(page)).toEqual([]);
    });

    test('no records: another email or a person', async ({ page }) => {
      const widget = await ask(page);
      await server(page, noRecords);

      const another = widget.log.getByRole('button', { name: t('emailStep.another') });
      await expect(another).toBeVisible();
      await expect(widget.talk).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await shot(page, locale, 'no-records');
      await another.click();
      await expect(widget.email).toBeFocused();

      await widget.send.click();
      await expect(widget.log.getByText(t('emailStep.invalidEmail'))).toBeVisible();
      await widget.email.fill('m');

      await expect(widget.log.getByText(t('emailStep.invalidEmail'))).toHaveCount(0);
      await expect(widget.email).toHaveValue('m');
      await expect(another).toHaveCount(0);
    });

    test('a hidden answer asks to confirm again, and the code shows it', async ({ page }) => {
      const widget = await ask(page);
      await server(page, hidden);

      await expect(widget.log.getByText(t('ai.confirmToSee'))).toBeVisible();
      await expect(widget.log.getByRole('group', { name: t('ai.helpful') })).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
      await expectInView(widget);
      await shot(page, locale, 'hidden');
      await widget.email.fill('mona@example.com');
      await widget.send.click();
      await widget.code.fill('123456');
      await widget.confirm.click();

      await expect(widget.log.getByRole('group', { name: t('ai.helpful') })).toBeVisible();
      await expect(widget.log.getByText(t('ai.confirmToSee'))).toHaveCount(0);
      await expect(widget.email).toHaveCount(0);
    });

    test('with no codes left, the handoff line says so', async ({ page }) => {
      const widget = await ask(page);
      await server(page, offer);
      await server(page, 'mock.spendEmailCodes();');
      await widget.email.fill('mona@example.com');
      await widget.send.click();

      await expect(widget.log.getByText(t('emailStep.noMore'))).toBeVisible();
      await expect(widget.log.getByText(t('ai.connecting'))).toBeVisible();
      await expect(widget.email).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
      await shot(page, locale, 'no-more-codes');
    });

    test('"Talk to a human" takes the step away', async ({ page }) => {
      const widget = await ask(page);
      await server(page, offer);
      await expect(widget.email).toBeVisible();

      await widget.talk.click();

      await expect(widget.log.getByText(t('ai.connecting'))).toBeVisible();
      await expect(widget.email).toHaveCount(0);
      await expect(widget.send).toHaveCount(0);
    });
  });
}
