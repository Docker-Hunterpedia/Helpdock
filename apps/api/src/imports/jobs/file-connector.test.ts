import { importRecordSchema } from '@helpdock/schemas';
import { describe, expect, it, vi } from 'vitest';
import { offeredArticles } from './file-connector.js';

const article = (locale: string) =>
  importRecordSchema.parse({
    entity: 'article',
    payload: {
      externalId: `article:${locale}`,
      sectionExternalId: 'section',
      locale,
      title: 'Title',
      bodyHtml: '<p>Body</p>',
      draft: false,
      internal: false,
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
  });

describe('offeredArticles', () => {
  it('leaves out a language the brand has not enabled and names it in the report', async () => {
    const log = vi.fn(async () => {});
    const context = { locales: ['en', 'fr'], log } as unknown as Parameters<
      typeof offeredArticles
    >[0];
    const records = ['en', 'ar', 'fr', 'de'].map(article);

    const kept = await offeredArticles(context, records);

    expect(kept.map((record) => record.payload.externalId)).toEqual([
      'article:en',
      'article:ar',
      'article:fr',
    ]);
    expect(log.mock.calls).toEqual([
      [
        {
          level: 'warning',
          entity: 'article',
          externalId: 'article:de',
          message: 'import.knowledge.locale-unsupported',
        },
      ],
    ]);
  });
});
