import { describe, expect, it, vi } from 'vitest';
import {
  HC_BRAND,
  type MemorySiteOptions,
  memorySiteContent,
} from '../../testing/help-center-site.js';
import { RedisStub } from '../../testing/redis-stub.js';
import { RedisPageCache } from './page-cache.js';
import {
  HelpCenterSite,
  LANGUAGE_COOKIE,
  PRIVATE_CACHE_CONTROL,
  PUBLIC_CACHE_CONTROL,
  type SiteRequest,
} from './site.js';

/** M17-01: the help center in the languages a brand offers (`HC/LanguageSwitcher`). */

const BASE = `/hc/${HC_BRAND}`;
const ORIGIN = 'https://desk.example.com';

const setup = (
  options: MemorySiteOptions = { enabledLocales: ['en', 'ar', 'fr', 'pt-BR', 'fa'] },
) =>
  new HelpCenterSite({
    content: memorySiteContent(options).content,
    hosts: { brandOf: () => Promise.resolve(null) },
    search: { search: vi.fn(() => Promise.resolve({ hits: [], total: 0 })) },
    feedback: {
      recordView: vi.fn(() => Promise.resolve()),
      recordVote: vi.fn(() => Promise.resolve()),
      popular: vi.fn(() => Promise.resolve([])),
    },
    cache: new RedisPageCache(new RedisStub().asRedis()),
    staff: {
      readerOf: (cookie) =>
        Promise.resolve(cookie === 'staff' ? { staffId: HC_BRAND, name: 'Lina' } : null),
      spendPass: () => Promise.resolve(null),
      cookieFor: () => Promise.resolve(''),
    },
    appUrl: ORIGIN,
    imageSources: [],
    visitorSecret: 'secret',
    feedbackBudget: () => Promise.resolve(true),
    log: { warn: vi.fn() },
  });

const request = (rest: string, extra: Partial<SiteRequest> = {}): SiteRequest => ({
  method: 'GET',
  host: 'desk.example.com',
  path: `${BASE}${rest}`,
  byHost: false,
  query: {},
  headers: {},
  cookies: {},
  ip: '203.0.113.9',
  ...extra,
});

describe('the plain address', () => {
  it.each([
    ['the remembered choice', { [LANGUAGE_COOKIE]: 'fr' }, 'ar', '/fr'],
    ['the browser', {}, 'de, pt-PT;q=0.8', '/pt-BR'],
    ['the default', { [LANGUAGE_COOKIE]: 'de' }, 'de', '/en'],
  ])('follows %s', async (_name, cookies, acceptLanguage, expected) => {
    const response = await setup().handle(request('', { cookies, headers: { acceptLanguage } }));

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`${BASE}${expected}`);
    expect(response.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
    expect(response.headers.vary).toBe('Accept-Language, Cookie');
  });

  it('ignores a cookie for a brand with two languages, and answers as before', async () => {
    const response = await setup({}).handle(
      request('', { cookies: { [LANGUAGE_COOKIE]: 'ar' }, headers: { acceptLanguage: 'en' } }),
    );

    expect(response.headers.location).toBe(`${BASE}/en`);
    expect(response.headers.vary).toBe('Accept-Language');
  });
});

describe('an address with a language', () => {
  it('wins over the remembered choice and the browser, and is cacheable for everyone', async () => {
    const response = await setup().handle(
      request('/fr', { cookies: { [LANGUAGE_COOKIE]: 'ar' }, headers: { acceptLanguage: 'ar' } }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toContain('<html lang="fr" dir="ltr">');
    expect(response.headers['cache-control']).toBe(PUBLIC_CACHE_CONTROL);
    expect(response.headers.vary).toBeUndefined();
    expect(response.cookies).toEqual([]);
  });

  it.each([
    ['/de/articles/refund-timelines', '/en/articles/refund-timelines'],
    ['/tr', '/en'],
    ['/pt-br/search', '/pt-BR/search'],
    ['/FR/sections/refunds', '/fr/sections/refunds'],
  ])('redirects %s to %s', async (asked, answered) => {
    const response = await setup().handle(request(asked));

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`${BASE}${answered}`);
    expect(response.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
  });

  it('keeps the search words through the redirect, encoded', async () => {
    const response = await setup().handle(
      request('/de/search', { query: { q: '//evil.test ?&' } }),
    );

    expect(response.headers.location).toBe(`${BASE}/en/search?q=%2F%2Fevil.test+%3F%26`);
  });

  it('lets staff preview a version in a language the brand has stopped', async () => {
    const site = setup({});
    const preview = { query: { preview: '1' }, cookies: { hd_hc_staff: 'staff' } };

    const staff = await site.handle(request('/fr/articles/refund-timelines', preview));
    const visitor = await site.handle(
      request('/fr/articles/refund-timelines', { query: { preview: '1' } }),
    );

    expect(staff.status).toBe(200);
    expect(visitor.status).toBe(302);
  });
});

describe('a Persian and a French page', () => {
  it('reads right to left in Persian, with English words where the catalog has none', async () => {
    const response = await setup().handle(request('/fa/articles/how-to-start-a-return'));

    expect(response.body).toContain('<html lang="fa" dir="rtl">');
    expect(response.body).toContain('not available in Persian');
    expect(response.body).toMatch(/شهریور|مهر/);
    expect(response.body).toContain('<article class="hd-stack hd-gap-20" lang="en" dir="ltr">');
    expect(response.body).toContain('<meta property="og:locale" content="fa_IR">');
    // The brand's own link labels have no Persian version.
    expect(response.body).toContain('lang="en" dir="ltr">Main site</a>');
  });

  it('names French in French on the fallback notice and marks the category names', async () => {
    const response = await setup().handle(request('/fr/articles/how-to-start-a-return'));

    expect(response.body).toContain('disponible en français');
    expect(response.body).toContain('lang="en" dir="ltr">Orders</a>');
  });
});

describe('search engines', () => {
  it('get an alternate per published version of an article, and per language of a home page', async () => {
    const site = setup();

    const article = await site.handle(request('/en/articles/refund-timelines'));
    const home = await site.handle(request('/en'));

    expect(article.body.match(/hreflang="([\w-]+)" href=/g)).toEqual([
      'hreflang="en" href=',
      'hreflang="fr" href=',
      'hreflang="ar" href=',
      'hreflang="x-default" href=',
    ]);
    expect(home.body).toContain(`hreflang="pt-BR" href="${ORIGIN}${BASE}/pt-BR"`);
  });

  it('are offered no page of a language the brand does not offer', async () => {
    const sitemap = await setup({}).handle(request('/sitemap.xml'));

    expect(sitemap.body).toContain(`${BASE}/ar/articles/refund-timelines`);
    expect(sitemap.body).not.toContain('/fr');
  });
});

describe('the switcher', () => {
  it('is one link with two languages, and nothing with one', async () => {
    const two = await setup({}).handle(request('/en'));
    const one = await setup({ enabledLocales: ['en'] }).handle(request('/en'));

    expect(two.body).toContain(
      `<a class="hd-lang" href="${BASE}/ar" lang="ar" hreflang="ar" dir="rtl">العربية</a>`,
    );
    expect(two.body).not.toContain('<details class="hd-languages">');
    expect(one.body).not.toContain('class="hd-lang"');
    expect(one.body).not.toContain('<details class="hd-languages">');
  });

  it('lists every language by its own name from three, leading to the same page', async () => {
    const response = await setup().handle(request('/fr/articles/refund-timelines'));

    expect(response.body).toContain('<details class="hd-languages">');
    expect(response.body).toContain(
      `href="${BASE}/pt-BR/articles/refund-timelines?choose=1" lang="pt-BR" hreflang="pt-BR" dir="ltr"><span>Português (Brasil)</span>`,
    );
    expect(response.body).toContain('dir="ltr" aria-current="true"><span>Français</span>');
  });

  it('remembers the choice and drops the marker', async () => {
    const response = await setup().handle(
      request('/fa/search', { query: { q: 'refund', choose: '1' } }),
    );

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`${BASE}/fa/search?q=refund`);
    expect(response.headers['cache-control']).toBe(PRIVATE_CACHE_CONTROL);
    expect(response.cookies).toEqual([
      { name: LANGUAGE_COOKIE, value: 'fa', path: BASE, maxAge: 31_536_000, secure: true },
    ]);
  });

  it('remembers nothing for a language the brand does not offer', async () => {
    const response = await setup().handle(request('/de', { query: { choose: '1' } }));

    expect(response.cookies).toEqual([]);
    expect(response.headers.location).toBe(`${BASE}/en?choose=1`);
  });
});
