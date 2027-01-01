import AxeBuilder from '@axe-core/playwright';
import type { Locale } from '@helpdock/i18n';
import { expect, type Locator, type Page } from '@playwright/test';
import { goInApp, submitPassword, submitTotp } from './flows.js';

/** What the phone specs of the ticket screens share (M17-07). */

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

export async function openPhoneTickets(page: Page, locale: Locale): Promise<void> {
  await submitPassword(page, locale);
  await submitTotp(page, locale);
  await page.getByRole('main').waitFor();
  await goInApp(page, '/tickets?view=all');
  await expect(page.getByRole('link', { name: /HD-1042/ })).toBeVisible();
}

export async function violations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  return result.violations.map(
    (violation) =>
      `${violation.id}: ${violation.help} — ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  );
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
}

/** Each control is at least 44 px both ways (DESIGN §6.5). */
export async function expectTouchTargets(...targets: readonly Locator[]): Promise<void> {
  for (const target of targets) {
    await expect
      .poll(async () => {
        const box = await target.boundingBox();
        return box === null ? 0 : Math.round(Math.min(box.width, box.height));
      })
      .toBeGreaterThanOrEqual(44);
  }
}
