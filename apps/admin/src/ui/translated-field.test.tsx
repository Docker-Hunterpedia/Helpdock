import type { CustomerLocale } from '@helpdock/i18n';
import { screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LOCALE_STORAGE_KEY } from '../app/preferences.js';
import { renderApp } from '../test/render.tsx';
import {
  TranslatedField,
  type TranslatedFieldProps,
  TranslatedGroup,
  type TranslatedGroupProps,
} from './translated-field.tsx';
import type { TranslatedValue } from './translated-value.js';

const FOUR: readonly CustomerLocale[] = ['en', 'ar', 'fr', 'tr'];

type FieldSetup = Partial<Omit<TranslatedFieldProps, 'value' | 'onChange'>> & {
  readonly initial?: TranslatedValue;
  readonly onChange?: (value: TranslatedValue) => void;
};

function Greeting({ initial = {}, onChange, ...props }: FieldSetup) {
  const [value, setValue] = useState(initial);

  return (
    <TranslatedField
      label="Greeting"
      languages={FOUR}
      defaultLanguage="en"
      maxLength={280}
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

type Category = 'name' | 'description';

function CategoryTexts({
  initial,
  ...props
}: Partial<Omit<TranslatedGroupProps<Category>, 'fields' | 'onChange'>> & {
  readonly initial: Record<Category, TranslatedValue>;
}) {
  const [values, setValues] = useState(initial);

  return (
    <TranslatedGroup<Category>
      languages={FOUR}
      defaultLanguage="en"
      {...props}
      fields={[
        { name: 'name', label: 'Name', value: values.name, maxLength: 120 },
        { name: 'description', label: 'Description', value: values.description, maxLength: 300 },
      ]}
      // Spread over the state this render saw, which is what a form does.
      onChange={(changed) => setValues({ ...values, ...changed })}
    />
  );
}

const tab = (name: string | RegExp) => screen.getByRole('tab', { name });
const box = () => screen.getByRole('textbox');

describe('with English and Arabic only', () => {
  it('draws a field for each, with its direction, and requires the default', () => {
    renderApp(<Greeting languages={['en', 'ar']} initial={{ en: 'Hi', ar: 'مرحبًا' }} />);

    const english = screen.getByRole('textbox', { name: 'Greeting · English' });
    const arabic = screen.getByRole('textbox', { name: 'Greeting · Arabic' });
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(english).toHaveAttribute('dir', 'ltr');
    expect(english).toBeRequired();
    expect(english).toHaveValue('Hi');
    expect(arabic).toHaveAttribute('dir', 'rtl');
    expect(arabic).toHaveAttribute('lang', 'ar');
    expect(arabic).not.toBeRequired();
  });

  it('takes the label, hint and direction an existing form gives its fields', () => {
    renderApp(
      <Greeting
        languages={['en', 'ar']}
        perLanguage={{
          en: { label: 'Greeting (English)', dir: 'auto' },
          ar: { label: 'Greeting (Arabic)', hint: 'Shown to Arabic visitors.' },
        }}
      />,
    );

    expect(screen.getByRole('textbox', { name: 'Greeting (English)' })).toHaveAttribute(
      'dir',
      'auto',
    );
    expect(screen.getByRole('textbox', { name: 'Greeting (Arabic)' })).toHaveAccessibleDescription(
      'Shown to Arabic visitors.',
    );
  });

  it('changes one language and keeps one the brand no longer offers', async () => {
    const onChange = vi.fn();
    const { user } = renderApp(
      <Greeting languages={['en', 'ar']} initial={{ fr: 'Bonjour' }} onChange={onChange} />,
    );

    await user.type(screen.getByRole('textbox', { name: 'Greeting · English' }), 'H');

    expect(onChange).toHaveBeenLastCalledWith({ fr: 'Bonjour', en: 'H' });
    expect(screen.queryByDisplayValue('Bonjour')).not.toBeInTheDocument();
  });

  it('shows an error under its field', () => {
    renderApp(<Greeting languages={['en', 'ar']} errors={{ ar: 'Too long.' }} />);

    const arabic = screen.getByRole('textbox', { name: 'Greeting · Arabic' });
    expect(arabic).toHaveAttribute('aria-invalid', 'true');
    expect(arabic).toHaveAccessibleDescription('Too long.');
  });
});

describe('with three languages or more', () => {
  const written = { en: 'Hi', ar: 'مرحبًا', fr: 'Bonjour' };

  it('draws one box with a tab per language, saying which are empty', () => {
    renderApp(<Greeting initial={written} />);

    const tabs = within(screen.getByRole('tablist', { name: 'Greeting: language' }));
    expect(tabs.getAllByRole('tab').map((one) => one.textContent)).toStrictEqual([
      'English',
      'العربية',
      'Français',
      'Türkçe· empty',
    ]);
    expect(tab('English')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Türkçe · empty')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Greeting' })).toHaveValue('Hi');
    expect(screen.getByRole('tabpanel', { name: 'English' })).toContainElement(box());
  });

  it("takes the direction and language of the tab's text", async () => {
    const { user } = renderApp(<Greeting initial={written} />);

    await user.click(tab('العربية'));
    expect(box()).toHaveAttribute('dir', 'rtl');
    expect(box()).toHaveAttribute('lang', 'ar');
    expect(box()).toHaveValue('مرحبًا');
    expect(box()).not.toBeRequired();

    await user.click(tab('Français'));
    expect(box()).toHaveAttribute('dir', 'ltr');
    expect(box()).toHaveAttribute('lang', 'fr');
  });

  it('moves along the tabs with the arrow keys, one tab stop in all', async () => {
    const { user } = renderApp(<Greeting initial={written} />);

    await user.tab();
    expect(tab('English')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab('العربية')).toHaveFocus();
    expect(tab('العربية')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(tab('Türkçe · empty')).toHaveFocus();
    await user.tab();
    expect(box()).toHaveFocus();
  });

  it('follows the reading direction in the Arabic app', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ar');
    const { user } = renderApp(<Greeting initial={written} />);

    await user.tab();
    await user.keyboard('{ArrowLeft}');

    expect(tab('العربية')).toHaveFocus();
    expect(tab('Türkçe · فارغة')).toBeInTheDocument();
  });

  it('says what customers see for an empty language and copies the default into it', async () => {
    const onChange = vi.fn();
    const { user } = renderApp(<Greeting initial={written} onChange={onChange} />);

    await user.click(tab('Türkçe · empty'));
    expect(
      screen.getByText('Turkish-speaking customers see the English text until you write one.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy the English text' }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...written, tr: 'Hi' });
    expect(box()).toHaveValue('Hi');
    expect(box()).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
  });

  it('says it in Arabic as the artboard does', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ar');
    const { user } = renderApp(<Greeting initial={written} />);

    await user.click(tab('Türkçe · فارغة'));

    expect(
      screen.getByText('يرى العملاء الناطقون بالتركية النص الإنجليزي إلى أن تكتب نصًا.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'نسخ النص الإنجليزي' })).toBeInTheDocument();
  });

  it('says nothing about a default text nobody has written', async () => {
    const { user } = renderApp(<Greeting initial={{ fr: 'Bonjour' }} />);

    await user.click(tab('Türkçe · empty'));

    expect(screen.queryByText(/until you write one/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
  });

  it("puts the brand's default first and offers no copy on it", () => {
    renderApp(<Greeting defaultLanguage="fr" />);

    expect(screen.getAllByRole('tab')[0]).toHaveAccessibleName('Français · empty');
    expect(box()).toBeRequired();
    expect(screen.queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
  });

  it('keeps and hides a language the brand no longer offers', async () => {
    const onChange = vi.fn();
    const { user } = renderApp(<Greeting initial={{ de: 'Hallo' }} onChange={onChange} />);

    await user.type(box(), 'H');

    expect(screen.queryByRole('tab', { name: /Deutsch/ })).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({ de: 'Hallo', en: 'H' });
  });

  it('limits the length and counts, on a multi-line box', async () => {
    const { user } = renderApp(<Greeting multiline showCount maxLength={4} />);

    await user.type(box(), 'Hello');

    expect(box().tagName).toBe('TEXTAREA');
    expect(box()).toHaveValue('Hell');
    expect(screen.getByText('4 / 4')).toBeInTheDocument();
  });

  it('marks the tab of an error that is not on screen', () => {
    renderApp(<Greeting errors={{ fr: 'Too long.' }} />);

    expect(tab('Français · empty · has an error')).toBeInTheDocument();
    expect(screen.queryByText('Too long.')).not.toBeInTheDocument();
  });

  it('moves to the first language with an error when a submit is refused', async () => {
    function Form() {
      const [refused, setRefused] = useState(0);

      return (
        <>
          <Greeting
            submitAttempt={refused}
            errors={refused === 0 ? undefined : { tr: 'Also wrong.', ar: 'Too long.' }}
          />
          <button type="button" onClick={() => setRefused(refused + 1)}>
            Save
          </button>
        </>
      );
    }
    const { user } = renderApp(<Form />);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(tab(/العربية/)).toHaveAttribute('aria-selected', 'true');
    expect(box()).toHaveFocus();
    expect(box()).toHaveAccessibleDescription('Too long.');

    // The next refusal brings the reader back from wherever they went.
    await user.click(tab(/English/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(tab(/العربية/)).toHaveAttribute('aria-selected', 'true');
  });
});

describe('a form with several texts', () => {
  const initial = {
    name: { en: 'Returns', fr: 'Retours' },
    description: { en: 'Sending an item back.' },
  };

  it('shares one row of tabs between them', async () => {
    const { user } = renderApp(<CategoryTexts initial={initial} />);

    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    await user.click(tab('Français'));

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Retours');
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('');
  });

  it('fills only the empty texts of the language shown, all in one change', async () => {
    const { user } = renderApp(<CategoryTexts initial={initial} />);

    await user.click(tab('Türkçe · empty'));
    await user.click(screen.getByRole('button', { name: 'Copy the English text' }));

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Returns');
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Sending an item back.',
    );
    await user.click(tab('Français'));
    await user.click(screen.getByRole('button', { name: 'Copy the English text' }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Retours');
  });

  it('draws each text in English and Arabic for a brand with those two', () => {
    renderApp(<CategoryTexts initial={initial} languages={['en', 'ar']} />);

    expect(screen.getAllByRole('textbox').map((input) => input.getAttribute('lang'))).toStrictEqual(
      ['en', 'ar', 'en', 'ar'],
    );
  });
});
