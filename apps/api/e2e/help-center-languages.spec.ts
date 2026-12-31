import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { HELP_CENTER_LANGUAGES_URL } from './fixtures.ts';
import { path, test } from './help-center-pages.ts';

/**
 * M17-01, `HC/LanguageSwitcher` and `HC/Article-FA`: the help center of a brand
 * that offers English, Arabic, French and Persian. The pages are the same for
 * both projects, so only one of them runs it.
 */

test.use({ baseURL: HELP_CENTER_LANGUAGES_URL });
test.skip(({ pageLocale }) => pageLocale !== 'en', 'one run covers every language');

const ARTICLE = '/articles/refund-timelines';

test('the French article is French, with its menu and no accessibility violation', async ({
  page,
}) => {
  await page.goto(path(`/fr${ARTICLE}`));

  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Délais de remboursement');
  await page.locator('.hd-languages summary').click();
  await expect(page.locator('.hd-languages-panel a')).toHaveText([
    'English',
    'العربية',
    'Français',
    'فارسی',
  ]);
  expect((await new AxeBuilder({ page }).exclude('iframe').analyze()).violations).toEqual([]);
});

test('the menu works from the keyboard and the choice is remembered', async ({ page }) => {
  await page.goto(path(`/en${ARTICLE}`));

  await page.locator('.hd-languages summary').focus();
  await page.keyboard.press('Enter');
  const french = page.getByRole('link', { name: 'Français' });
  await french.focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(path(`/fr${ARTICLE}`));
  // The plain address now goes to the choice, whatever the browser asks for.
  await page.goto(path(''));
  await expect(page).toHaveURL(path('/fr'));
});

test('a Persian reader gets a right-to-left page, and English where a word is missing', async ({
  page,
}) => {
  await page.goto(path(`/fa${ARTICLE}`));

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('article')).toHaveAttribute('lang', 'en');
  await expect(page.locator('article')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByText('Was this article helpful?')).toBeVisible();
  expect((await new AxeBuilder({ page }).exclude('iframe').analyze()).violations).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the menu still opens and leads to the same page', async ({ page }) => {
    await page.goto(path(`/en${ARTICLE}`));

    await page.locator('.hd-languages summary').click();
    await page.getByRole('link', { name: 'العربية' }).click();

    await expect(page).toHaveURL(path(`/ar${ARTICLE}`));
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('the menu opens in two columns of 44 px targets, within the screen', async ({ page }) => {
    await page.goto(path(`/fr${ARTICLE}`));

    await page.locator('.hd-languages summary').click();
    const boxes = await Promise.all(
      (await page.locator('.hd-languages-panel a').all()).map((link) => link.boundingBox()),
    );

    expect(boxes[0]?.y).toBe(boxes[1]?.y);
    expect(boxes[2]?.y).toBeGreaterThan(boxes[0]?.y ?? 0);
    expect(boxes.every((box) => (box?.height ?? 0) >= 44)).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
});
