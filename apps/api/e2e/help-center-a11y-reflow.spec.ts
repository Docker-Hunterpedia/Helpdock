import { expect } from '@playwright/test';
import { HELP_CENTER_URL, HELP_CENTER_WALL_URL } from './fixtures.ts';
import { FALLBACK_ARTICLE, PAGES, path, reflowProblems, test, ZOOMS } from './help-center-pages.ts';

/**
 * Zoom and reflow on the published help center (M9-04; WCAG 1.4.4 Resize
 * Text, 1.4.10 Reflow; `docs/completed/accessibility-audit.md`). Browser zoom
 * shrinks the CSS viewport: on a 1280 × 1024 window 200 % is 640 × 512 CSS px
 * and 400 % is 320 × 256. Each page type, once per language (the `en` and
 * `ar` projects), is opened at both sizes and must not scroll sideways, must
 * keep every link, button and field inside the viewport and under its own
 * centre, and must not cut off the text of a heading, button, link or strip.
 * Reflow does not depend on the colour scheme, so the specs run in light.
 */

test.use({ reducedMotion: 'reduce', baseURL: HELP_CENTER_URL });

for (const [zoom, viewport] of ZOOMS) {
  test.describe(zoom, () => {
    test.use({ viewport });

    test('every page type reflows: no sideways scroll, every control reachable, no text cut off', async ({
      page,
      pageLocale,
    }) => {
      const found: string[] = [];
      const check = async (state: string) => {
        await page.evaluate(() => document.fonts.ready);
        for (const line of await reflowProblems(page)) {
          found.push(`${state}: ${line}`);
        }
      };

      for (const [name, rest, status] of PAGES) {
        const response = await page.goto(path(`/${pageLocale}${rest}`));
        expect(response?.status(), name).toBe(status);
        await check(name);
      }
      if (pageLocale === 'ar') {
        await page.goto(path(FALLBACK_ARTICLE));
        await check('article in the default language, with the notice');
      }
      const wall = await page.goto(`${HELP_CENTER_WALL_URL}${path(`/${pageLocale}`)}`);
      expect(wall?.status()).toBe(401);
      await check('internal-only wall');

      expect(found).toEqual([]);
    });
  });
}
