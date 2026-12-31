import type { CustomerLocale } from '@helpdock/i18n';
import { describe, expect, it } from 'vitest';
import { MOCK_HELP_CENTER, MockHelpCenterApi } from '../../help-center/mock-api.js';
import {
  articlesOf,
  breadcrumb,
  countArticles,
  filterArticles,
  filterLanguages,
  languageChips,
  NO_FILTERS,
  nameIn,
  orderedCategories,
  primaryVersion,
  sectionsOf,
  titleOf,
} from './article-rows.js';

const M = MOCK_HELP_CENTER;
const structure = await new MockHelpCenterApi().structure();
const titles = (filters: Partial<typeof NO_FILTERS>) =>
  filterArticles(structure, { ...NO_FILTERS, ...filters }).map((row) =>
    titleOf(row, 'en', structure.defaultLocale),
  );

describe('the article list’s rules', () => {
  it('lists every article in the tree’s order, category first', () => {
    expect(titles({})[0]).toBe('Where is my order?');
    expect(titles({})).toHaveLength(structure.articles.length);
  });

  it('narrows by section, title, status, visibility and missing language', () => {
    expect(titles({ sectionId: M.sections.refunds })).toHaveLength(6);
    expect(titles({ q: 'REFUND EXC' })).toEqual(['Refund exceptions: who approves what']);
    expect(titles({ q: 'مواعيد' })).toEqual(['Refund timelines']);
    expect(titles({ status: 'scheduled' })).toEqual(['Partial refunds for bundles']);
    expect(titles({ visibility: 'internal' })).toEqual(['Refund exceptions: who approves what']);
    expect(titles({ language: 'missing_ar' })).toEqual([
      'Where is my order?',
      'Refunds to a closed or expired card',
      'How we calculate restocking fees',
    ]);
    expect(titles({ language: 'missing_en' })).toEqual([]);
  });

  it('shows a row by the default language’s version and titles it in the reader’s', () => {
    const timelines = structure.articles.find((row) => row.id === M.articles.timelines);
    if (timelines === undefined) {
      throw new Error('the fixture has no timelines article');
    }

    expect(primaryVersion(timelines, 'en')?.status).toBe('published');
    expect(primaryVersion(timelines, 'ar')?.status).toBe('scheduled');
    expect(titleOf(timelines, 'ar', 'en')).toBe('مواعيد استرداد المبالغ');
    expect(titleOf({ ...timelines, versions: [] }, 'ar', 'en')).toBe(timelines.slug);
  });

  it('names a place in the reader’s language, falling back to the other', () => {
    expect(breadcrumb(structure, M.sections.refunds, 'ar')).toBe(
      'المرتجعات والاسترداد › المبالغ المستردة',
    );
    expect(nameIn({ en: '', ar: 'الحساب' }, 'en')).toBe('الحساب');
    expect(breadcrumb(structure, 'missing', 'en')).toBe('');
  });

  it('counts articles per section and per category, and orders children', () => {
    const counts = countArticles(structure);

    expect(counts.bySection.get(M.sections.refunds)).toBe(6);
    expect(counts.byCategory.get(M.categories.returns)).toBe(6);
    expect(orderedCategories(structure).map((row) => row.id)[0]).toBe(M.categories.orders);
    expect(sectionsOf(structure, M.categories.returns).map((row) => row.id)).toEqual([
      M.sections.starting,
      M.sections.refunds,
      M.sections.damaged,
    ]);
    expect(articlesOf(structure, M.sections.refunds)[0]?.id).toBe(M.articles.timelines);
  });
});

describe('the languages a row draws (M17-04)', () => {
  const written = (...locales: CustomerLocale[]) => {
    const [first] = structure.articles;
    const version = first?.versions[0];
    if (first === undefined || version === undefined) {
      throw new Error('the fixture has no article');
    }
    return { ...first, versions: locales.map((locale) => ({ ...version, locale })) };
  };
  const enabled: CustomerLocale[] = ['en', 'ar', 'fr', 'es', 'de', 'tr'];

  it('counts written languages past four chips', () => {
    expect(languageChips(written(...enabled), enabled)).toEqual({
      written: ['en', 'ar', 'fr'],
      more: ['es', 'de', 'tr'],
      missing: [],
    });
  });

  it('keeps the fourth chip for what is missing', () => {
    expect(languageChips(written('en', 'ar', 'fr', 'es'), enabled)).toEqual({
      written: ['en', 'ar'],
      more: ['fr', 'es'],
      missing: ['de', 'tr'],
    });
  });

  it('leaves out a language the brand has stopped', () => {
    expect(languageChips(written('en', 'fr'), ['en', 'ar'])).toEqual({
      written: ['en'],
      more: [],
      missing: ['ar'],
    });
  });

  it('offers the filter in the brand’s languages, two keeping their old order', () => {
    expect(filterLanguages(['en', 'ar'])).toEqual(['ar', 'en']);
    expect(filterLanguages(['fr', 'en'])).toEqual(['fr', 'en']);
  });
});
