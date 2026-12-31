import { TELEGRAM_WELCOME_MAX_LENGTH } from '@helpdock/schemas';
import { Box, TextField, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useId } from 'react';
import { useT } from '../../../../app/i18n.js';
import { Field, fieldDescribedBy } from '../../../../ui/field.tsx';
import { Switch } from '../../../../ui/switch.tsx';
import { TranslatedField } from '../../../../ui/translated-field.tsx';
import {
  hintEach,
  splitTranslatedValue,
  toTranslatedValue,
} from '../../../../ui/translated-value.js';
import { useBrandTextLanguages } from '../../../../ui/use-brand-text-languages.js';
import type { BotDraft } from './bot-draft.js';
import { FormSection } from './form-section.tsx';

/**
 * Welcome and language (M6-04): whether `/start` asks for a language, the
 * question it asks with the two buttons — one text for both languages, because
 * the contact's is not known yet — and the welcome per language, sent once the
 * language is chosen.
 */
export function WelcomeSection({
  draft,
  errors,
  submitAttempt,
  onChange,
}: {
  readonly draft: BotDraft;
  readonly errors: {
    readonly languagePrompt?: string | undefined;
    readonly welcomeEn?: string | undefined;
    readonly welcomeAr?: string | undefined;
  };
  readonly submitAttempt: number;
  onChange<
    K extends 'languagePick' | 'languagePrompt' | 'welcomeEn' | 'welcomeAr' | 'welcomeTranslations',
  >(key: K, value: BotDraft[K]): void;
}): ReactNode {
  const t = useT();
  const languages = useBrandTextLanguages();
  const promptId = useId();
  const hint = t('channels:telegram.detail.welcome.hint', { max: TELEGRAM_WELCOME_MAX_LENGTH });
  const hints = hintEach(languages.languages, hint);
  const promptHint = t('channels:telegram.detail.welcome.promptHint');

  return (
    <FormSection
      heading={t('channels:telegram.detail.welcome.heading')}
      caption={t('channels:telegram.detail.welcome.caption')}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 3 }}>
        <Switch
          checked={draft.languagePick}
          label={t('channels:telegram.detail.welcome.languagePick')}
          onChange={(checked) => {
            onChange('languagePick', checked);
          }}
        />
        <Typography component="span" sx={{ fontSize: 14 }} aria-hidden="true">
          {t('channels:telegram.detail.welcome.languagePick')}
        </Typography>
      </Box>

      <Field
        id={promptId}
        label={t('channels:telegram.detail.welcome.prompt')}
        hint={promptHint}
        error={errors.languagePrompt}
      >
        <TextField
          id={promptId}
          value={draft.languagePrompt}
          disabled={!draft.languagePick}
          error={errors.languagePrompt !== undefined}
          onChange={(event) => {
            onChange('languagePrompt', event.target.value);
          }}
          slotProps={{
            htmlInput: {
              dir: 'auto',
              'aria-describedby': fieldDescribedBy(promptId, {
                hint: promptHint,
                error: errors.languagePrompt,
              }),
              'aria-invalid': errors.languagePrompt !== undefined,
            },
          }}
        />
      </Field>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' },
          gap: 4,
        }}
      >
        <TranslatedField
          {...languages}
          submitAttempt={submitAttempt}
          label={t('channels:telegram.detail.welcome.name')}
          multiline
          requiredLanguages={[]}
          value={toTranslatedValue(
            { en: draft.welcomeEn, ar: draft.welcomeAr },
            draft.welcomeTranslations,
          )}
          errors={{
            ...(errors.welcomeEn ? { en: errors.welcomeEn } : {}),
            ...(errors.welcomeAr ? { ar: errors.welcomeAr } : {}),
          }}
          perLanguage={{
            ...hints,
            en: { ...hints.en, label: t('channels:telegram.detail.welcome.en') },
            ar: { ...hints.ar, label: t('channels:telegram.detail.welcome.ar') },
          }}
          onChange={(value) => {
            const { en, ar, translations } = splitTranslatedValue(value);
            onChange('welcomeEn', en);
            onChange('welcomeAr', ar);
            onChange('welcomeTranslations', translations);
          }}
        />
      </Box>
    </FormSection>
  );
}
