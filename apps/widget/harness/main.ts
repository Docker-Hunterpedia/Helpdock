import { dir, negotiateLocale } from '@helpdock/i18n/registry';
import { defineWidgetElement, ELEMENT_NAME, installCommandApi } from '../src/embed.js';
import {
  LINA,
  SAMPLE_AI_ANSWER,
  SAMPLE_AI_EMAIL_OFFER,
  SAMPLE_AI_HANDOFF,
  SAMPLE_AI_NO_RECORDS,
  SAMPLE_AI_RECORD_ANSWER,
  SAMPLE_AI_RECORDS_DOWN,
  type SampleOptions,
  sampleLocaleOf,
  sampleMockOptions,
} from '../src/transport/fixtures.js';
import { MockTransport } from '../src/transport/mock.js';
import type { WidgetMode } from '../src/transport/types.js';

/**
 * The widget on an otherwise empty page, wired to the mock transport and
 * configured from the query string, e.g.
 * `/?locale=fr&mode=chat_articles&availability=closed&prechat=1&captcha=pow`. The mock is
 * exposed as `window.helpdock` so a Playwright test can play the agent side
 * and the network.
 */
const params = new URLSearchParams(location.search);
const locale = negotiateLocale(params.get('locale') ?? '') ?? 'en';
const content = sampleLocaleOf(locale);
document.documentElement.lang = locale;
document.documentElement.dir = dir(locale);

const options: SampleOptions = {
  mode: (params.get('mode') as WidgetMode | null) ?? 'chat',
  availability: (params.get('availability') as SampleOptions['availability']) ?? 'online',
  preChat: params.get('prechat') === '1',
  transcript: params.get('transcript') !== '0',
  scheme: (params.get('scheme') as SampleOptions['scheme']) ?? 'light',
  ...(params.get('captcha') === 'pow' ? { captcha: 'pow' as const } : {}),
};

// `hours=never`: the team is away and its calendar never opens. `hours=absent`:
// a server older than M7-06, which sends no hours with a conversation.
const hoursParam = params.get('hours');
// `label=…`: a brand's own launcher words, to see a long one on a narrow page.
const label = params.get('label');
const sample = sampleMockOptions(locale, options);
const config: typeof sample.config =
  label === null
    ? sample.config
    : (asked) => {
        const answered = sample.config(asked);
        const launcher = { ...answered.theme.launcher, style: 'icon_text' as const, label };
        return { ...answered, theme: { ...answered.theme, launcher } };
      };
const mock = new MockTransport({
  ...sample,
  config,
  ...(hoursParam === 'never'
    ? { hours: { open: false, next_open_at: null, timezone: 'Asia/Dubai' } }
    : hoursParam === 'absent'
      ? { hours: null }
      : {}),
});
Object.assign(window, {
  helpdock: {
    mock,
    agent: LINA,
    ai: {
      answer: SAMPLE_AI_ANSWER[content],
      handoff: SAMPLE_AI_HANDOFF[content],
      recordAnswer: SAMPLE_AI_RECORD_ANSWER[content],
      recordsDown: SAMPLE_AI_RECORDS_DOWN[content],
      emailOffer: SAMPLE_AI_EMAIL_OFFER[content],
      noRecords: SAMPLE_AI_NO_RECORDS[content],
    },
  },
});

defineWidgetElement({ createTransport: () => mock, pageLocale: () => locale });
installCommandApi(window as unknown as Record<string, unknown>);

const element = document.createElement(ELEMENT_NAME);
element.setAttribute('brand', 'helpdock');
element.setAttribute('locale', locale);
document.body.append(element);
