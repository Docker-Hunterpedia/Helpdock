import { describe, expect, it } from 'vitest';
import { aiMeta, readAiMeta, toTicketMessageAi, toWidgetMessageAi } from './ai-meta.js';
import { answerBody } from './answer-body.js';

const ID = '01900000-0000-7000-8000-00000000000a';

const record = (connectionKind: 'woocommerce' | 'custom', type = 'Order') => ({
  marker: 2,
  record: {
    connectionId: ID,
    connectionName: 'Our shop',
    connectionKind,
    type,
    title: '#2041',
  },
});

const article = {
  marker: 1,
  chunkId: ID,
  title: 'Shipping',
  url: null,
  articleId: null,
  visibility: 'public' as const,
};

describe('stored citations (M24-09)', () => {
  it('still reads a row written before records could be cited', () => {
    const stored = { ...aiMeta('answer', { citations: [article] }) };

    expect(readAiMeta(stored)?.citations).toEqual([article]);
    expect(toWidgetMessageAi(stored)?.citations).toEqual([
      { marker: 1, title: 'Shipping', url: null, articleId: null },
    ]);
  });

  it.each([
    ['woocommerce', 'Order', true],
    ['custom', 'Order', false],
    ['woocommerce', 'Subscription', false],
  ] as const)('tells the widget a %s %s is named by Helpdock: %s', (kind, type, order) => {
    const [citation] =
      toWidgetMessageAi(aiMeta('answer', { citations: [record(kind, type)] }))?.citations ?? [];

    expect(citation).toEqual({
      marker: 2,
      title: '#2041',
      url: null,
      articleId: null,
      record: { type, order },
    });
  });

  it('shows staff the connection and the number', () => {
    expect(
      toTicketMessageAi(aiMeta('answer', { citations: [record('custom')] }))?.citations,
    ).toEqual([
      {
        marker: 2,
        title: '#2041',
        url: null,
        visibility: 'public',
        record: { connection: 'Our shop', type: 'Order', ownConnector: false },
      },
    ]);
  });
});

describe('answerBody with records', () => {
  it.each([
    ['en', 'woocommerce', 'Order', 'Based on your order #2041'],
    ['ar', 'woocommerce', 'Order', 'استنادًا إلى طلبك #2041'],
    ['en', 'custom', 'Booking', 'Based on your Booking #2041'],
  ] as const)('says in %s what a %s %s answer is based on', (locale, kind, type, line) => {
    const body = answerBody('Shipped.', [record(kind, type)], locale);

    expect(body.text).toContain(line);
    expect(body.html).not.toContain('<a ');
  });
});
