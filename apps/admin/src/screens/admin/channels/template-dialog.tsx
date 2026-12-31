import { type CustomerLocale, LOCALE_REGISTRY, type Locale, staffLocaleOf } from '@helpdock/i18n';
import {
  AUTO_REPLY_PLACEHOLDERS,
  type AutoReplyKind,
  type AutoReplyTemplate,
  type AutoReplyTemplates,
  autoReplyTemplateSchema,
} from '@helpdock/schemas';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material';
import { Eye } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { Field } from '../../../ui/field.tsx';
import { TranslatedGroup } from '../../../ui/translated-field.tsx';
import { type TranslatedValue, translationsField } from '../../../ui/translated-value.js';
import type { BrandTextLanguages } from '../../../ui/use-brand-text-languages.js';

/**
 * The template editor of `Admin/Channels · Outgoing email`: a 720 px Dialog
 * (DESIGN §6.4) with the subject, the plain-text body, the placeholders it may
 * use, and a Preview filled with a sample ticket in the template's own
 * language. A brand with up to two languages opens it for one of them; with
 * more, subject and body share one row of language tabs
 * (`Admin/Translated-Texts`).
 *
 * The preview fills the placeholders the way the api does
 * (`apps/api/src/email/email-copy.ts`): the four named ones, and nothing else.
 */

const SAMPLE: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  en: {
    '{{ticket.number}}': 'HD-1042',
    '{{contact.first_name}}': 'Mona',
    '{{department.name}}': 'Billing',
    '{{brand.name}}': 'Helpdock',
  },
  ar: {
    '{{ticket.number}}': 'HD-1039',
    '{{contact.first_name}}': 'سارة',
    '{{department.name}}': 'الفوترة',
    '{{brand.name}}': 'Helpdock',
  },
};

export const fillSample = (text: string, locale: Locale): string =>
  Object.entries(SAMPLE[locale]).reduce(
    (filled, [placeholder, value]) => filled.replaceAll(placeholder, value),
    text,
  );

interface Texts {
  readonly subject: TranslatedValue;
  readonly body: TranslatedValue;
}

const textsOf = (templates: AutoReplyTemplates): Texts => {
  const all: Partial<Record<string, AutoReplyTemplate>> = {
    ...templates.translations,
    en: templates.en,
    ar: templates.ar,
  };
  const pick = (part: keyof AutoReplyTemplate): TranslatedValue =>
    Object.fromEntries(
      Object.entries(all).map(([language, template]) => [language, template?.[part] ?? '']),
    );

  return { subject: pick('subject'), body: pick('body') };
};

const isBlank = (text: string | undefined): boolean => (text ?? '').trim() === '';

/**
 * English and Arabic need both halves. Another language is written whole or
 * not at all.
 */
const isComplete = (texts: Texts, language: CustomerLocale): boolean => {
  const subject = texts.subject[language];
  const body = texts.body[language];
  const written = !isBlank(subject) || !isBlank(body);

  return language !== 'en' && language !== 'ar' && !written
    ? true
    : autoReplyTemplateSchema.safeParse({ subject, body }).success;
};

/** The templates to save, with `edited` languages taken from what was typed. */
const templatesOf = (
  stored: AutoReplyTemplates,
  texts: Texts,
  edited: readonly CustomerLocale[],
): AutoReplyTemplates => {
  const next: Partial<Record<string, AutoReplyTemplate>> = { ...stored.translations };
  const columns = { en: stored.en, ar: stored.ar };

  for (const language of edited) {
    const template = {
      subject: (texts.subject[language] ?? '').trim(),
      body: (texts.body[language] ?? '').trim(),
    };
    if (language === 'en' || language === 'ar') {
      columns[language] = template;
    } else if (template.subject === '' && template.body === '') {
      delete next[language];
    } else {
      next[language] = template;
    }
  }

  return {
    ...columns,
    ...translationsField('translations', next, stored.translations),
  };
};

export function TemplateDialog({
  kind,
  locale,
  languages,
  templates,
  busy,
  onCancel,
  onSave,
}: {
  readonly kind: AutoReplyKind;
  /** The one language edited; left out, every language shares the dialog. */
  readonly locale: CustomerLocale | undefined;
  readonly languages: BrandTextLanguages;
  readonly templates: AutoReplyTemplates;
  readonly busy: boolean;
  onCancel(): void;
  onSave(templates: AutoReplyTemplates): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const id = useId();
  const [texts, setTexts] = useState(() => textsOf(templates));
  const [attempt, setAttempt] = useState(0);
  const [wrong, setWrong] = useState<readonly CustomerLocale[]>([]);
  const [preview, setPreview] = useState(false);
  const [shown, setShown] = useState<CustomerLocale>(
    languages.initialLanguage ?? languages.defaultLanguage,
  );

  const previewed = locale ?? shown;
  const dir = LOCALE_REGISTRY[previewed].dir;
  const subject = texts.subject[previewed] ?? '';
  const body = texts.body[previewed] ?? '';
  const write = (part: keyof Texts, text: string): void => {
    setTexts((held) => ({ ...held, [part]: { ...held[part], [previewed]: text } }));
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    // The dialog is portalled, but React still bubbles its submit through the
    // Auto-replies form it is rendered from; that form must not save too.
    event.stopPropagation();
    const edited = locale === undefined ? languages.languages : [locale];
    const incomplete = edited.filter((language) => !isComplete(texts, language));
    setWrong(incomplete);
    setAttempt((held) => held + 1);
    if (incomplete.length === 0) {
      onSave(templatesOf(templates, texts, edited));
    }
  };

  const kindName = t(`channels:template.kinds.${kind}`);
  const title =
    locale === undefined
      ? kindName
      : t('channels:template.title', {
          kind: kindName,
          language:
            locale === 'en' || locale === 'ar'
              ? t(`channels:template.languages.${locale}`)
              : t(`common:translated.language.${locale}`),
        });
  const required = t('channels:template.required');
  const errorsFor = (part: keyof Texts): Partial<Record<CustomerLocale, string>> =>
    Object.fromEntries(
      wrong
        .filter((language) => isBlank(texts[part][language]))
        .map((language) => [language, required]),
    );
  const placeholders = t('channels:template.placeholders', {
    list: AUTO_REPLY_PLACEHOLDERS.join(', '),
  });
  const isWrong = wrong.includes(previewed);

  return (
    <Dialog
      open
      onClose={onCancel}
      fullWidth
      aria-labelledby={`${id}-title`}
      slotProps={{ paper: { sx: { maxWidth: 720 } } }}
    >
      <Box component="form" noValidate onSubmit={submit}>
        <DialogTitle id={`${id}-title`} sx={{ fontSize: 16, fontWeight: 600 }}>
          {title}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {locale === undefined ? (
            <TranslatedGroup
              languages={languages.languages}
              defaultLanguage={languages.defaultLanguage}
              initialLanguage={languages.initialLanguage}
              submitAttempt={attempt}
              onShownChange={setShown}
              fields={[
                {
                  name: 'subject',
                  label: t('channels:template.subject'),
                  value: texts.subject,
                  maxLength: 200,
                  requiredLanguages: ['en', 'ar'],
                  errors: errorsFor('subject'),
                },
                {
                  name: 'body',
                  label: t('channels:template.body'),
                  value: texts.body,
                  maxLength: 4000,
                  multiline: true,
                  rows: 6,
                  requiredLanguages: ['en', 'ar'],
                  errors: errorsFor('body'),
                  perLanguage: Object.fromEntries(
                    languages.languages.map((language) => [language, { hint: placeholders }]),
                  ),
                },
              ]}
              onChange={(changed) => setTexts((held) => ({ ...held, ...changed }))}
            />
          ) : (
            <>
              <Field
                id={`${id}-subject`}
                label={t('channels:template.subject')}
                error={isWrong ? required : undefined}
              >
                <TextField
                  id={`${id}-subject`}
                  size="small"
                  value={subject}
                  error={isWrong && isBlank(subject)}
                  onChange={(event) => write('subject', event.target.value)}
                  slotProps={{ htmlInput: { maxLength: 200, dir, lang: locale } }}
                />
              </Field>
              <Field id={`${id}-body`} label={t('channels:template.body')} hint={placeholders}>
                <TextField
                  id={`${id}-body`}
                  multiline
                  minRows={6}
                  value={body}
                  error={isWrong && isBlank(body)}
                  onChange={(event) => write('body', event.target.value)}
                  slotProps={{ htmlInput: { maxLength: 4000, dir, lang: locale } }}
                />
              </Field>
            </>
          )}

          {preview ? (
            <Box
              component="section"
              aria-label={t('channels:template.previewHeading')}
              dir={dir}
              lang={previewed}
              sx={{
                padding: 4,
                borderRadius: '6px',
                border: `1px solid ${tokens['border.default']}`,
                backgroundColor: tokens['bg.canvas'],
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {t('channels:template.previewHeading')}
              </Typography>
              <Typography variant="bodyStrong">
                {fillSample(subject, staffLocaleOf(previewed))}
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>
                {fillSample(body, staffLocaleOf(previewed))}
              </Typography>
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions sx={{ padding: 4, gap: 2 }}>
          <Button variant="text" onClick={onCancel} disabled={busy}>
            {t('channels:template.cancel')}
          </Button>
          <Button
            variant="outlined"
            startIcon={<Eye size={14} aria-hidden="true" />}
            aria-pressed={preview}
            onClick={() => {
              setPreview((held) => !held);
            }}
          >
            {preview ? t('channels:template.hidePreview') : t('channels:template.preview')}
          </Button>
          <Button type="submit" variant="contained" disabled={busy}>
            {t('channels:template.save')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
