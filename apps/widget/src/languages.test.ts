import en from '@helpdock/i18n/locales/en/widget.json';
import fr from '@helpdock/i18n/locales/fr/widget.json';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineWidgetElement, ELEMENT_NAME } from './embed.js';
import { WidgetController } from './state/controller.js';
import { sampleConfig, sampleMockOptions } from './transport/fixtures.js';
import { MockTransport } from './transport/mock.js';
import { createRemoteTransport } from './transport/remote.js';
import type { WidgetLocale } from './transport/types.js';

const transports: MockTransport[] = [];
let answered: string | undefined;
let browser: readonly string[] = [];

beforeAll(() => {
  defineWidgetElement({
    createTransport: () => {
      const mock = new MockTransport(sampleMockOptions('en'));
      vi.spyOn(mock, 'getConfig').mockImplementation(async (locale, candidates) => {
        mock.calls.push({ method: 'getConfig', args: [locale, candidates] });
        const { locale: _, ...config } = sampleConfig(locale);
        return answered === undefined ? config : { ...config, locale: answered };
      });
      transports.push(mock);
      return mock;
    },
    pageLocale: () => 'fr-FR',
    browserLocales: () => browser,
  });
});

afterEach(() => {
  document.body.replaceChildren();
  transports.length = 0;
  answered = undefined;
  browser = [];
});

const place = async (locale?: string) => {
  const element = document.createElement(ELEMENT_NAME);
  element.setAttribute('brand', 'acme');
  if (locale) {
    element.setAttribute('locale', locale);
  }
  document.body.append(element);
  const launcher = await vi.waitFor(() => {
    const found = element.shadowRoot?.querySelector('.hd-launcher');
    expect(found).toBeTruthy();
    return found as Element;
  });
  const asked = transports[0]?.calls.find((call) => call.method === 'getConfig')?.args;
  return { element, asked, label: launcher.getAttribute('aria-label') };
};

describe('the language of the element', () => {
  it('asks in the order attribute, page, browser, and sends a bundled one for an older server', async () => {
    browser = ['fr', 'ar-SA', 'en-US'];
    const { asked } = await place('fa-IR');

    expect(asked).toEqual(['ar', ['fa', 'fr', 'ar', 'en']]);
  });

  it('speaks the language the server chose, from the first paint', async () => {
    answered = 'fr';
    const { element, label } = await place();

    expect(label).toBe(fr.launcher.open);
    expect(element.getAttribute('lang')).toBe('fr');
  });

  it.each([undefined, 'zz'])(
    'stays with what it asked for when the answer is %s',
    async (value) => {
      answered = value;
      const { element, asked, label } = await place();

      expect(asked?.[0]).toBe('en');
      expect(label).toBe(en.launcher.open);
      expect(element.getAttribute('lang')).toBe('en');
    },
  );

  it('turns right to left for Persian, with English words', async () => {
    answered = 'fa';
    const { element, label } = await place();

    expect(element.getAttribute('dir')).toBe('rtl');
    expect(element.shadowRoot?.querySelector('[dir="rtl"]')).toBeTruthy();
    expect(label).toBe(en.launcher.open);
  });
});

describe('WidgetController and the words', () => {
  it('readies the chosen language before the config can be drawn', async () => {
    const mock = new MockTransport(sampleMockOptions('en'));
    const seen: unknown[] = [];
    const controller: WidgetController = new WidgetController(mock, 'en', {
      candidates: ['fr'],
      prepare: async (locale: WidgetLocale) => {
        seen.push(locale, controller.state.config);
      },
    });

    await controller.init();

    expect(seen).toEqual(['fr', null]);
    expect(controller.state.locale).toBe('fr');
  });

  it('keeps an identity that arrives while the words are on their way', async () => {
    const mock = new MockTransport(sampleMockOptions('en'));
    const identity = { user_id: 'u-42', ts: 1, signature: 'abc' };
    const controller: WidgetController = new WidgetController(mock, 'en', {
      prepare: () => controller.identify(identity),
    });

    await controller.init();

    const sessions = mock.calls.filter((call) => call.method === 'startSession');
    expect(sessions.at(-1)?.args).toEqual([identity]);
  });
});

describe('the config request (M17-01)', () => {
  const asked = async (candidates?: WidgetLocale[]) => {
    const fetch = vi.fn(async () => new Response('{}', { status: 500 }));
    const transport = createRemoteTransport({
      apiOrigin: 'https://support.example.com',
      brand: 'brand-1',
      storage: { getItem: () => null, setItem: () => undefined },
      fetch,
      network: null,
    });
    await transport.getConfig('en', candidates).catch(() => undefined);
    return new URL(String(fetch.mock.calls[0]?.at(0))).search;
  };

  it('sends the candidates joined by commas beside the old parameter', async () => {
    expect(await asked(['fr', 'pt-BR', 'en'])).toBe('?locale=en&locales=fr,pt-BR,en');
  });

  it('sends only the old parameter without candidates', async () => {
    expect(await asked([])).toBe('?locale=en');
  });
});
