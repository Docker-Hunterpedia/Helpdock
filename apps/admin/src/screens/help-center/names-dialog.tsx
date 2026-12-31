import {
  HC_CATEGORY_DESCRIPTION_MAX,
  HC_NAME_MAX,
  type HcDescriptions,
  type HcNames,
} from '@helpdock/schemas';
import { type ReactNode, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { ConfirmDialog } from '../../ui/confirm-dialog.tsx';
import { TranslatedGroup } from '../../ui/translated-field.tsx';
import {
  fromTranslatedValue,
  languageLayout,
  type TranslatedValue,
  toTranslatedValue,
  translationsField,
} from '../../ui/translated-value.js';
import { useBrandTextLanguages } from '../../ui/use-brand-text-languages.js';

interface Texts {
  readonly name: TranslatedValue;
  readonly description: TranslatedValue;
}

export interface EditedNames {
  readonly names: HcNames;
  readonly descriptions?: HcDescriptions | undefined;
}

const textsOf = (initial: EditedNames | undefined): Texts => ({
  name: toTranslatedValue(
    { en: initial?.names.en ?? '', ar: initial?.names.ar ?? '' },
    initial?.names.translations,
  ),
  description: toTranslatedValue(
    { en: initial?.descriptions?.en ?? '', ar: initial?.descriptions?.ar ?? '' },
    initial?.descriptions?.translations,
  ),
});

const textOf = (value: TranslatedValue, stored: HcNames | HcDescriptions | undefined): HcNames => {
  const { en, ar, translations } = fromTranslatedValue(value, { en: '', ar: '' });

  return { en, ar, ...translationsField('translations', translations, stored?.translations) };
};

/**
 * Naming a category or section (`Admin/Translated-Texts`), in the DESIGN §6.4
 * Dialog. An English or an Arabic name is enough; the other languages fall
 * back on the help center, as a missing translation does.
 */
export function NamesDialog({
  open,
  title,
  busy,
  initial,
  withDescription = false,
  confirmLabel,
  onSubmit,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly busy: boolean;
  /** What is being edited; left out while creating. */
  readonly initial?: EditedNames | undefined;
  readonly withDescription?: boolean | undefined;
  /** Defaults to "Create". */
  readonly confirmLabel?: string | undefined;
  onSubmit(names: HcNames, descriptions: HcDescriptions | undefined): void;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const brand = useBrandTextLanguages();
  const [texts, setTexts] = useState(() => textsOf(initial));
  const [attempt, setAttempt] = useState(0);
  const needsEnglish = !brand.languages.some((language) => language === 'en' || language === 'ar');
  const languages = needsEnglish ? ['en' as const, ...brand.languages] : brand.languages;
  const tabbed = languageLayout(languages, brand.defaultLanguage).mode === 'tabs';
  const nameless = (texts.name.en ?? '').trim() === '' && (texts.name.ar ?? '').trim() === '';
  const wrong = attempt > 0 && nameless;

  const reset = (): void => {
    setTexts(textsOf(initial));
    setAttempt(0);
  };

  const confirm = (): void => {
    if (nameless) {
      setAttempt((held) => held + 1);
      return;
    }
    onSubmit(
      textOf(texts.name, initial?.names),
      withDescription ? textOf(texts.description, initial?.descriptions) : undefined,
    );
    reset();
  };

  return (
    <ConfirmDialog
      open={open}
      title={title}
      body={t(tabbed ? 'helpCenter:tree.dialog.bodyTabs' : 'helpCenter:tree.dialog.body')}
      busy={busy}
      confirmLabel={confirmLabel ?? t('helpCenter:tree.dialog.create')}
      // With tabs the English may be hidden, so confirming says what is missing.
      confirmDisabled={!tabbed && nameless}
      onClose={() => {
        reset();
        onClose();
      }}
      onConfirm={confirm}
    >
      <TranslatedGroup
        languages={languages}
        defaultLanguage={brand.defaultLanguage}
        initialLanguage={brand.initialLanguage}
        submitAttempt={attempt}
        fields={[
          {
            name: 'name',
            label: t('helpCenter:tree.dialog.name'),
            value: texts.name,
            maxLength: HC_NAME_MAX,
            autoFocus: true,
            requiredLanguages: [],
            errors: wrong
              ? { [languages.includes('en') ? 'en' : 'ar']: t('helpCenter:tree.dialog.nameNeeded') }
              : {},
            perLanguage: {
              en: {
                label: t('helpCenter:tree.dialog.english'),
                hint: needsEnglish ? t('common:translated.teamHint') : undefined,
              },
              ar: { label: t('helpCenter:tree.dialog.arabic') },
            },
          },
          ...(withDescription
            ? [
                {
                  name: 'description' as const,
                  label: t('helpCenter:tree.dialog.description'),
                  value: texts.description,
                  maxLength: HC_CATEGORY_DESCRIPTION_MAX,
                  requiredLanguages: [],
                },
              ]
            : []),
        ]}
        onChange={(changed) => setTexts((held) => ({ ...held, ...changed }))}
      />
    </ConfirmDialog>
  );
}
