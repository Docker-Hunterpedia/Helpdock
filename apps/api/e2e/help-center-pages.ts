import AxeBuilder from '@axe-core/playwright';
import { createI18n } from '@helpdock/i18n';
import { test as base, expect, type Page } from '@playwright/test';

/**
 * What the accessibility and portal specs over `help-center-server.ts` share
 * (M9-04, M21-10): the language the project runs in, the catalog the pages
 * read, the page types a reader can reach, the in-page checks, and the
 * portal's sign-in.
 */

export const BRAND = '0192c3f0-1a2b-7c3d-8e4f-0000000000b1';

/** The `en` or `ar` project the spec runs in (`playwright.config.ts`). */
export const test = base.extend<{ pageLocale: 'en' | 'ar' }>({
  pageLocale: ['en', { option: true }],
});

/** The `hcSite` catalog the pages are rendered from, so a spec asserts the reader's words, not ids. */
export const strings = (locale: 'en' | 'ar') => {
  const t = createI18n({ lng: locale }).getFixedT(locale, 'hcSite');
  return (key: string, options?: Record<string, unknown>): string =>
    (t as unknown as (key: string, options?: Record<string, unknown>) => string)(key, options);
};

export const path = (rest: string) => `/hc/${BRAND}${rest}`;

/** Every page type a reader can reach, by the path after the locale, and the status it answers. */
export const PAGES = [
  ['home', '', 200],
  ['category', '/categories/returns-and-refunds', 200],
  ['section', '/sections/refunds', 200],
  ['article', '/articles/refund-timelines', 200],
  ['article, comment step', '/articles/refund-timelines?feedback=no', 200],
  ['article, thanks', '/articles/refund-timelines?feedback=1', 200],
  ['search, nothing asked', '/search', 200],
  ['search, results', '/search?q=refund', 200],
  ['search, nothing found', '/search?q=warranty', 200],
  ['not found', '/articles/approving-large-refunds', 404],
  ['archived', '/articles/returning-sale-items', 410],
] as const;

/** An article only the default language has: the Arabic reader gets it in English, with a notice. */
export const FALLBACK_ARTICLE = '/ar/articles/how-to-start-a-return';

export interface PageStop {
  readonly name: string;
  /** Where the element is in the document, so a stop met twice is the cycle closing. */
  readonly index: number;
  readonly ring: boolean;
  readonly visible: boolean;
}

/**
 * Tabs once all the way round a page, from its first stop until a stop comes
 * round again, and reports each stop's focus ring and size. `unreached` names
 * what is tabbable and never had focus (the video player's frame is out of
 * scope: once Tab is inside it, the ring is the provider's own).
 */
export async function tabCycle(page: Page): Promise<{ stops: PageStop[]; unreached: string[] }> {
  const stops: PageStop[] = [];
  const seen = new Set<number>();
  let last = -1;
  for (let presses = 0; presses < 150; presses += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active === null || active === document.body) {
        return null;
      }
      const drawn = (element: Element | null) => {
        if (element === null) {
          return false;
        }
        const style = getComputedStyle(element);
        return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2;
      };
      const box = active.getBoundingClientRect();
      return {
        index: [...document.querySelectorAll('*')].indexOf(active),
        name: `${active.tagName.toLowerCase()} ${(active.getAttribute('aria-label') ?? active.textContent ?? '').trim().slice(0, 40)}`,
        ring: drawn(active) || drawn(active.parentElement),
        visible: box.width > 1 && box.height > 1,
      };
    });
    if (stop === null || stop.index === last) {
      // Focus left the page, or is still inside the same frame.
      last = stop?.index ?? -1;
      continue;
    }
    if (seen.has(stop.index)) {
      break;
    }
    last = stop.index;
    seen.add(stop.index);
    stops.push(stop);
  }
  const unreached = await page.evaluate(
    (reached) => {
      const visited = new Set(reached);
      const all = [...document.querySelectorAll('*')];
      return [
        ...document.querySelectorAll<HTMLElement>(
          'a[href], button, input, textarea, select, summary, [tabindex]',
        ),
      ]
        .filter(
          (element) =>
            element.tabIndex >= 0 &&
            !element.matches(':disabled, iframe, input[type=hidden]') &&
            element.getClientRects().length > 0 &&
            element.checkVisibility({ visibilityProperty: true }) &&
            !visited.has(all.indexOf(element)),
        )
        .map(
          (element) =>
            `${element.tagName.toLowerCase()} ${(element.textContent ?? '').trim().slice(0, 40)}`,
        );
    },
    [...seen],
  );
  return { stops, unreached };
}

/** Every icon on the page and what stops it from being drawn in the text colour. */
export function iconProblems(page: Page): Promise<{ count: number; problems: string[] }> {
  return page.evaluate(() => {
    const icons = [...document.querySelectorAll<SVGElement>('main svg, header svg, footer svg')];
    const problems: string[] = [];
    for (const icon of icons) {
      const style = getComputedStyle(icon);
      const box = icon.getBoundingClientRect();
      const why: string[] = [];
      if (style.display === 'none') {
        why.push('display: none');
      }
      if (style.visibility !== 'visible' || Number(style.opacity) === 0) {
        why.push('invisible');
      }
      if (box.width < 8 || box.height < 8) {
        why.push(`${box.width} x ${box.height} px`);
      }
      if (icon.querySelectorAll('path, circle, rect, line, polyline, polygon').length === 0) {
        why.push('nothing drawn');
      }
      if (icon.getAttribute('stroke') !== 'currentColor') {
        why.push(`stroke="${icon.getAttribute('stroke')}"`);
      }
      if (style.stroke !== style.color) {
        why.push(`stroke ${style.stroke} is not the text colour ${style.color}`);
      }
      if (why.length > 0) {
        const owner = icon.parentElement;
        problems.push(
          `icon in ${owner?.className.split(' ')[0] || owner?.tagName.toLowerCase()} "${(owner?.textContent ?? '').trim().slice(0, 24)}": ${why.join(', ')}`,
        );
      }
    }
    return { count: icons.length, problems };
  });
}

/** axe against WCAG 2.1 A and AA, one line per violation. */
export async function violations(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // The article's video is a third-party player; its frame is not ours to audit.
    .exclude('iframe')
    .analyze();
  return result.violations.map(
    (violation) =>
      `${violation.id} (${violation.nodes.length}): ${violation.help} — ${violation.nodes
        .map((node) => node.target.join(' '))
        .join(', ')}`,
  );
}

/** Browser zoom on a 1280 × 1024 window, as CSS viewports. */
export const ZOOMS = [
  ['200 % zoom (640 CSS px)', { width: 640, height: 512 }],
  ['400 % zoom (320 CSS px)', { width: 320, height: 256 }],
] as const;

/** Runs in the page: what is wrong with the page at this viewport. */
export function reflowProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const scroller = document.scrollingElement ?? document.documentElement;
    if (scroller.scrollWidth > scroller.clientWidth) {
      problems.push(
        `the page scrolls sideways (${scroller.scrollWidth} > ${scroller.clientWidth})`,
      );
    }
    const name = (element: Element): string =>
      `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(' ')[0]}` : ''} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 32)}"`;

    const controls = document.querySelectorAll<HTMLElement>(
      'a[href], button, input:not([type=hidden]), textarea, select',
    );
    for (const control of controls) {
      // The skip link is clipped to 1 px until it has focus, by design.
      if (control.matches('.hd-skip') || control.getClientRects().length === 0) {
        continue;
      }
      // Not drawn: `visibility: hidden`, or inside a closed `<details>`, which keeps its boxes.
      if (!control.checkVisibility({ visibilityProperty: true })) {
        continue;
      }
      control.scrollIntoView({ block: 'center', inline: 'nearest' });
      // A link that wraps has one box per line; its first line is the one to reach.
      const boxes = [...control.getClientRects()].filter((box) => box.width > 0 && box.height > 0);
      const first = boxes[0];
      if (first === undefined) {
        continue;
      }
      if (boxes.some((box) => box.left < -0.5 || box.right > scroller.clientWidth + 0.5)) {
        problems.push(`${name(control)} leaves the viewport sideways`);
        continue;
      }
      const hit = document.elementFromPoint(
        first.left + first.width / 2,
        first.top + first.height / 2,
      );
      // The signed-in menu, once opened, lies over the page until it is closed again.
      const menu = hit?.closest('.hd-menu-panel');
      if (menu && !menu.contains(control)) {
        continue;
      }
      if (
        !hit ||
        !(control === hit || control.contains(hit) || hit.closest('label')?.contains(control))
      ) {
        problems.push(
          `${name(control)} is clipped or covered (its centre is on ${hit ? name(hit) : 'nothing'})`,
        );
      }
    }

    const texts = document.querySelectorAll<HTMLElement>(
      'h1, h2, h3, button, a, label, legend, [role=status], [role=note], .hd-badge, .hd-chip, .hd-caption, .hd-label-internal',
    );
    for (const element of texts) {
      if (element.matches('.hd-skip') || element.closest('pre, table')) {
        continue;
      }
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1) {
        problems.push(
          `${name(element)} cuts its text off sideways (${element.scrollWidth} > ${element.clientWidth})`,
        );
      }
      if (
        element.tagName === 'BUTTON' &&
        element.clientHeight > 0 &&
        element.scrollHeight > element.clientHeight + 1
      ) {
        problems.push(`${name(element)} cuts its text off at the bottom`);
      }
    }
    return problems;
  });
}

/** The link the portal server emailed to an address, as a path the browser can open. */
export async function emailedLink(page: Page, email: string): Promise<string> {
  const response = await page.request.get(`/__e2e/link?email=${encodeURIComponent(email)}`);
  const { url } = (await response.json()) as { url: string | null };
  expect(url, `a link for ${email}`).not.toBeNull();
  const link = new URL(url ?? '');
  return `${link.pathname}${link.search}`;
}

/** Fills the portal's sign-in form and sends it. */
export async function requestLink(page: Page, locale: 'en' | 'ar', email: string): Promise<void> {
  const t = strings(locale);
  await page.goto(path(`/sign-in?lang=${locale}`));
  await page.getByLabel(t('portal.signIn.email')).fill(email);
  await page.getByRole('button', { name: t('portal.signIn.submit') }).click();
}

/**
 * Asks for a link, follows it and presses Continue: the real flow, ending on
 * the list. Answers the link it used, which is spent from then on.
 */
export async function signIn(page: Page, locale: 'en' | 'ar', email: string): Promise<string> {
  const t = strings(locale);
  await requestLink(page, locale, email);
  await expect(page.getByRole('heading', { level: 1, name: t('portal.sent.title') })).toBeVisible();
  const link = await emailedLink(page, email);
  await page.goto(link);
  await page.getByRole('button', { name: t('portal.confirm.submit') }).click();
  await expect(page).toHaveURL(new RegExp(`/tickets\\?lang=${locale}$`));
  return link;
}
