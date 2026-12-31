import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkCatalogFile,
  checkCatalogs,
  flattenCatalog,
  formatCompleteness,
  widgetBudget,
} from './check-catalogs.ts';

const check = (
  locale: string,
  english: Record<string, string>,
  translation: Record<string, string>,
  namespace = 'csat',
) =>
  checkCatalogFile({
    locale,
    namespace,
    english: new Map(Object.entries(english)),
    translation: new Map(Object.entries(translation)),
  });

const greeting = { hello: 'Hello {{name}}' };
const seats = {
  seats_one: '{{count}} seat in {{room}}',
  seats_other: '{{count}} seats in {{room}}',
};
const arabicSeats = {
  seats_zero: 'لا مقاعد',
  seats_one: 'مقعد واحد في {{room}}',
  seats_two: 'مقعدان في {{room}}',
  seats_few: '{{count}} مقاعد في {{room}}',
  seats_many: '{{count}} مقعدًا في {{room}}',
  seats_other: '{{count}} مقعد في {{room}}',
};

describe('keys', () => {
  it('accepts a partial translation outside Arabic', () => {
    expect(check('fr', { a: 'One', b: 'Two' }, { a: 'Un' })).toEqual([]);
  });

  it('rejects a key English does not have', () => {
    expect(check('fr', { a: 'One' }, { b: 'Deux' })).toEqual([
      'b: remove this key; English does not have it',
    ]);
  });

  it('asks Arabic for every English key', () => {
    expect(check('ar', { a: 'One', b: 'Two' }, { a: 'واحد' })).toEqual([
      'b: add this key; "ar" must be complete',
    ]);
  });

  it('rejects an empty text', () => {
    expect(check('fr', { a: 'One' }, { a: ' ' })).toEqual([
      'a: translate this text, or remove the key so that English is shown',
    ]);
  });
});

describe('plural forms', () => {
  it('accepts the six Arabic forms, with the count left out where Arabic does so', () => {
    expect(check('ar', seats, arabicSeats)).toEqual([]);
  });

  it('names a missing Arabic form', () => {
    const { seats_two: _, ...withoutDual } = arabicSeats;

    expect(check('ar', seats, withoutDual)).toEqual([
      'seats_two: add this plural form; "ar" needs zero, one, two, few, many, other',
    ]);
  });

  it('asks for every form of a set the language has started', () => {
    expect(check('fr', seats, { seats_other: '{{count}} places dans {{room}}' })).toEqual([
      'seats_one: add this plural form; "fr" needs one, many, other',
      'seats_many: add this plural form; "fr" needs one, many, other',
    ]);
  });

  it('rejects a form the language does not use', () => {
    expect(
      check('tr', seats, {
        seats_one: '{{count}} {{room}}',
        seats_few: '{{count}} {{room}}',
        seats_other: '{{count}} {{room}}',
      }),
    ).toEqual(['seats_few: remove this key; "tr" only has the plural forms one, other']);
  });

  it('asks for the count in the catch-all form', () => {
    expect(check('id', seats, { seats_other: 'Kursi di {{room}}' })).toEqual([
      'seats_other: add {{count}}, copied exactly from the English text',
    ]);
  });

  it('rejects the plain key of a plural set', () => {
    expect(check('id', seats, { seats: 'Kursi' })[0]).toBe(
      'seats: English counts with this key; write seats_other',
    );
  });

  it('treats a key that only looks plural as a plain key', () => {
    expect(check('fr', { reason_other: 'Other' }, { reason_other: 'Autre' })).toEqual([]);
  });
});

describe('placeholders', () => {
  it('accepts the English placeholder in another position', () => {
    expect(check('fr', greeting, { hello: '{{name}}, bonjour' })).toEqual([]);
  });

  it.each([
    ['translated', 'Bonjour {{nom}}'],
    ['broken', 'Bonjour {{name}'],
  ])('rejects a %s placeholder', (_, text) => {
    expect(check('fr', greeting, { hello: text })).toContain(
      'hello: add {{name}}, copied exactly from the English text',
    );
  });

  it('rejects a placeholder English does not have', () => {
    expect(check('fr', { a: 'Hello' }, { a: 'Bonjour {{name}}' })).toEqual([
      'a: remove {{name}}, or copy it exactly from the English text',
    ]);
  });

  it('rejects the unescaped form of a placeholder', () => {
    expect(check('fr', greeting, { hello: 'Bonjour {{- name}}' })).toContain(
      'hello: remove {{- name}}, or copy it exactly from the English text',
    );
  });

  it('rejects a count whose number format was changed in a plural form', () => {
    const english = { n_one: '{{count, number}} item', n_other: '{{count, number}} items' };

    expect(check('id', english, { n_other: '{{count, currency}} barang' })).toEqual([
      'n_other: remove {{count, currency}}, or copy it exactly from the English text',
    ]);
  });

  it('keeps the count outside a plural set', () => {
    expect(check('fr', { a: '{{count}} left' }, { a: 'Il en reste' })).toEqual([
      'a: add {{count}}, copied exactly from the English text',
    ]);
  });
});

describe('text that is not plain text', () => {
  const plain = { a: 'Send' };

  it.each([
    ['markup', '<img src=x onerror=alert(1)>', 'remove the markup <img src=x onerror=alert(1)>'],
    ['a lone angle bracket', 'Envoyer >', 'remove the extra ">"'],
    ['a script address', 'JavaScript:alert(1)', 'remove "javascript:"'],
    ['a nested translation', '$t(admin:secret)', 'remove "$t("'],
    ['a right-to-left override', 'Envoyer\u202egpj', 'control character U+202E'],
    ['a bidi isolate', '\u2067Envoyer', 'control character U+2067'],
    ['a control character', 'Envoyer\u0007', 'control character U+0007'],
    ['an added line break', 'Envoyer\nici', 'remove the line break'],
  ])('rejects %s', (_, text, message) => {
    expect(check('fr', plain, { a: text })).toEqual([expect.stringContaining(message)]);
  });

  it.each([
    ['the tags English uses', 'via <bdi>{{name}}</bdi>', 'par <bdi>{{name}}</bdi>'],
    ['the brackets English uses', 'Name <a@b.test>', 'Nom <a@b.test>'],
    ['the line breaks English uses', 'Hi\n\nBye', 'Salut\n\nAu revoir'],
    ['the direction marks and joiners', 'Export .md', 'تصدير \u200e.md می\u200cشود\u200f'],
  ])('accepts %s', (_, source, text) => {
    expect(check('fr', { a: source }, { a: text })).toEqual([]);
  });

  it('rejects a tag added beside the ones English uses', () => {
    expect(check('fr', { a: '<b>Open</b>' }, { a: '<b>Ouvert</b><br>' })).toEqual([
      'a: remove the markup <br>; only the tags in the English text may be used',
    ]);
  });
});

describe('web and email addresses', () => {
  it.each([
    ['a link', 'Voir https://evil.example/x', 'https://evil.example/x'],
    ['a bare domain', 'Voir evil.com', 'evil.com'],
    ['an email address', 'Écrire à a@evil.com', 'a@evil.com'],
  ])('rejects %s that English does not have', (_name, text, address) => {
    expect(check('fr', { a: 'See the help page' }, { a: text })).toEqual([
      `a: remove "${address}"; only addresses in the English text may be used`,
    ]);
  });

  it('rejects an address that replaces the English one', () => {
    expect(check('fr', { a: 'See https://helpdock.org' }, { a: 'Voir https://evil.com' })).toEqual([
      'a: remove "https://evil.com"; only addresses in the English text may be used',
    ]);
  });

  it('accepts the English address before Arabic punctuation, and a translated sample email', () => {
    const english = { a: 'Use https://a.example, then save' };
    expect(check('ar', english, { a: 'استخدم https://a.example، ثم احفظ' })).toEqual([]);
    expect(check('fr', { a: 'Like name@example.com' }, { a: 'Comme nom@exemple.com' })).toEqual([]);
  });
});

describe('the widget length budget', () => {
  const english = { send: 'Send your message' };
  const limit = widgetBudget(english.send);

  it('allows half as long again as English, plus 20 characters', () => {
    expect(limit).toBe(46);
    expect(check('de', english, { send: 'x'.repeat(limit) }, 'widget')).toEqual([]);
  });

  it('rejects one character more', () => {
    expect(check('de', english, { send: 'x'.repeat(limit + 1) }, 'widget')).toEqual([
      'send: shorten to 46 characters or fewer (now 47); the chat widget is narrow',
    ]);
  });

  it('does not count placeholders or invisible marks', () => {
    const source = { a: 'Hi {{name}}' };

    expect(
      check('fr', source, { a: `{{name}}\u200f${'x'.repeat(widgetBudget(source.a))}` }, 'widget'),
    ).toEqual([]);
  });

  it('leaves other namespaces unbounded', () => {
    expect(check('de', english, { send: 'x'.repeat(200) })).toEqual([]);
  });
});

describe('flattenCatalog', () => {
  it('reports anything that is neither text nor a group', () => {
    expect(flattenCatalog({ a: { b: 'x', c: 1, d: ['y'], e: null } })).toEqual({
      entries: new Map([['a.b', 'x']]),
      invalid: ['a.c', 'a.d', 'a.e'],
    });
  });

  it('reports a file that is not an object', () => {
    expect(flattenCatalog('text').invalid).toEqual(['(the whole file)']);
  });
});

describe('checkCatalogs', () => {
  let root = '';
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const locales = (files: Record<string, string>): string => {
    root = mkdtempSync(join(tmpdir(), 'catalogs-'));
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(root, name, '..'), { recursive: true });
      writeFileSync(join(root, name), content);
    }
    return root;
  };
  const en = { 'en/common.json': '{"a":"One","b":"Two"}', 'en/widget.json': '{"c":"Three"}' };

  it('names the file in each problem and counts what is translated', () => {
    const { problems, completeness } = checkCatalogs(
      locales({ ...en, 'fr/common.json': '{"a":"Un","z":"?"}' }),
    );

    expect(problems).toEqual(['fr/common.json: z: remove this key; English does not have it']);
    expect(completeness.map(formatCompleteness)).toEqual([
      'fr: 33 % of all strings (1/3). Files: common 50 %',
    ]);
  });

  it('reports a file that is not JSON', () => {
    const { problems } = checkCatalogs(locales({ ...en, 'fr/common.json': '{"a":"Un",}' }));

    expect(problems).toEqual([
      expect.stringMatching(/^fr\/common\.json: not valid JSON; check the commas and quotes/),
    ]);
  });

  it('asks Arabic for every file', () => {
    const { problems } = checkCatalogs(
      locales({ ...en, 'ar/common.json': '{"a":"واحد","b":"اثنان"}' }),
    );

    expect(problems).toEqual(['ar/widget.json: add this file; "ar" must be complete']);
  });

  it('rejects a file English does not have, and a folder that is not a language code', () => {
    const { problems } = checkCatalogs(
      locales({ ...en, 'fr/extra.json': '{}', 'pt_BR/common.json': '{}' }),
    );

    expect(problems).toEqual([
      'fr/extra.json: remove this file; there is no en/extra.json',
      'pt_BR/: rename this folder to a language code such as "de" or "pt-BR"',
    ]);
  });
});
