import { type CustomerLocale, LOCALE_REGISTRY, staffLocaleOf } from '@helpdock/i18n';
import {
  AGENT_PLACEHOLDERS,
  agentPlaceholderValues,
  EMAIL_SIGNATURE_MAX_LENGTH,
  EMAIL_SIGNATURE_MAX_LINES,
  type EmailSignature,
  type Profile,
  renderSignature,
} from '@helpdock/schemas';
import { Box, Button, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useT } from '../../app/i18n.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { currentBrand, useEmailApi, useSession, useStaffApi } from '../../auth/session.tsx';
import { emailKeys } from '../../email/api.js';
import { isDirty } from '../../ui/dirty.js';
import { TranslatedField } from '../../ui/translated-field.tsx';
import {
  hintEach,
  languageLayout,
  splitTranslatedValue,
  toTranslatedValue,
  translationsField,
} from '../../ui/translated-value.js';
import { useOwnTextLanguages } from '../../ui/use-brand-text-languages.js';
import { useEmailAction } from '../admin/channels/section-card.tsx';

/**
 * Your account › Email signature (artboard `AdminSignature`, M2-05): the lines
 * added under a person's public email replies, in English and in Arabic, with
 * a preview of the end of a reply in each language that updates as they type.
 *
 * Over six lines, the field turns red and says so, and Save stays enabled so
 * the error is announced when it is pressed (the artboard's invalid state).
 * The page header and the tab row are Your account's (`account-page.tsx`).
 */

const lines = (value: string): readonly string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

/**
 * What the preview fills a placeholder with: the person's own profile, in the
 * language of the block. The department is the ticket's, which a signature
 * being edited has none of, so `{{department.name}}` is left spelled out.
 */
const previewValues = (
  profile: Profile | undefined,
  language: CustomerLocale,
  brandName: string | undefined,
): ReadonlyMap<string, string> => {
  const values = new Map<string, string>();
  if (profile !== undefined) {
    const filled = agentPlaceholderValues(
      {
        fullName: profile.name,
        publicName: profile.publicName,
        jobTitleEn: profile.jobTitleEn,
        jobTitleAr: profile.jobTitleAr,
        phone: profile.phone,
      },
      staffLocaleOf(language),
      null,
    );
    const ownTitle =
      language === 'en' || language === 'ar' ? undefined : profile.jobTitleTranslations?.[language];
    for (const [key, value] of filled) {
      if (key !== 'department.name') {
        values.set(key, key === 'agent.title' ? (ownTitle ?? value) : value);
      }
    }
  }
  if (brandName !== undefined) {
    values.set('brand.name', brandName);
  }

  return values;
};

export const tooManyLines = (value: string): boolean =>
  value.replace(/\s+$/u, '').split(/\r?\n/).length > EMAIL_SIGNATURE_MAX_LINES;

export function SignatureTab(): ReactNode {
  const t = useT();
  const api = useEmailApi();
  const tokens = useSemanticTokens();
  const queryClient = useQueryClient();
  const id = useId();

  const stored = useQuery({ queryKey: emailKeys.signature(), queryFn: () => api.signature() });
  const staffApi = useStaffApi();
  const brand = currentBrand(useSession());
  const profile = useQuery({ queryKey: ['me', 'profile'], queryFn: () => staffApi.profile() });
  const [draft, setDraft] = useState<EmailSignature>({ en: '', ar: '' });
  const [checked, setChecked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState<CustomerLocale>();
  const languages = useOwnTextLanguages();

  useEffect(() => {
    if (stored.data !== undefined) {
      setDraft(stored.data);
    }
  }, [stored.data]);

  const save = useEmailAction(
    (request: EmailSignature) => api.saveSignature(request),
    t('me:signature.saved'),
    (saved: EmailSignature) => {
      queryClient.setQueryData(emailKeys.signature(), saved);
      setChecked(false);
    },
  );

  const dirty = stored.data !== undefined && isDirty(draft, stored.data);

  const written = toTranslatedValue({ en: draft.en, ar: draft.ar }, draft.translations);
  const tooLong = Object.entries(written).filter(([, text]) => tooManyLines(text));
  const errors = Object.fromEntries(
    checked ? tooLong.map(([language]) => [language, t('me:signature.tooManyLines')]) : [],
  );
  const layout = languageLayout(languages.languages, languages.defaultLanguage);
  const previewed =
    layout.mode === 'tabs' ? [shown ?? languages.defaultLanguage] : layout.languages;
  const hints = hintEach(languages.languages, t('me:signature.otherHint'));

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setChecked(true);
    setAttempt((held) => held + 1);
    if (tooLong.length === 0) {
      save.mutate(draft);
    }
  };

  const card = {
    borderRadius: '10px',
    border: `1px solid ${tokens['border.default']}`,
    backgroundColor: tokens['bg.surface'],
  } as const;

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 640px) minmax(0, 420px)' },
        gap: 6,
        alignItems: 'start',
      }}
    >
      <Box
        component="form"
        noValidate
        onSubmit={submit}
        aria-labelledby={`${id}-heading`}
        sx={{ ...card, display: 'flex', flexDirection: 'column' }}
      >
        <Box
          sx={{
            paddingBlock: 4,
            paddingInline: 5,
            borderBlockEnd: `1px solid ${tokens['border.default']}`,
          }}
        >
          <Typography id={`${id}-heading`} variant="h3" component="h2" sx={{ fontSize: 16 }}>
            {t('me:signature.heading')}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: 13 }}>
            {t('me:signature.caption')}
          </Typography>
          <Typography
            variant="caption"
            component="p"
            sx={{ color: 'text.secondary', fontSize: 13, marginBlockStart: 1 }}
          >
            {t('me:signature.placeholdersHint', {
              placeholders: [...AGENT_PLACEHOLDERS, 'brand.name']
                .map((name) => `{{${name}}}`)
                .join(', '),
            })}
          </Typography>
        </Box>

        <Box sx={{ padding: 5, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <TranslatedField
            {...languages}
            submitAttempt={attempt}
            onShownChange={setShown}
            label={t('me:signature.name')}
            maxLength={EMAIL_SIGNATURE_MAX_LENGTH}
            multiline
            rows={4}
            requiredLanguages={[]}
            value={written}
            errors={errors}
            perLanguage={{
              ...hints,
              en: { label: t('me:signature.en'), hint: t('me:signature.enHint') },
              ar: {
                label: `${t('me:signature.ar')} · ${t('me:signature.arNative')}`,
                hint: t('me:signature.arHint'),
              },
            }}
            onChange={(value) => {
              const { en, ar, translations } = splitTranslatedValue(value);
              setDraft({
                en,
                ar,
                ...translationsField('translations', translations, stored.data?.translations),
              });
            }}
          />
        </Box>

        <Box
          sx={{
            paddingBlock: 3,
            paddingInline: 5,
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 2,
            borderBlockStart: `1px solid ${tokens['border.default']}`,
            backgroundColor: tokens['bg.canvas'],
            borderEndStartRadius: '10px',
            borderEndEndRadius: '10px',
          }}
        >
          <Button
            variant="text"
            disabled={save.isPending || !dirty}
            onClick={() => {
              if (stored.data !== undefined) {
                setDraft(stored.data);
                setChecked(false);
              }
            }}
          >
            {t('me:signature.discard')}
          </Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !dirty}>
            {t('me:signature.save')}
          </Button>
        </Box>
      </Box>

      <Box
        component="aside"
        aria-labelledby={`${id}-preview`}
        sx={{ ...card, padding: 5, display: 'flex', flexDirection: 'column', gap: 4 }}
      >
        <Box>
          <Typography id={`${id}-preview`} variant="h3" component="h2" sx={{ fontSize: 16 }}>
            {t('me:signature.previewHeading')}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: 13 }}>
            {t('me:signature.previewCaption')}
          </Typography>
        </Box>
        {previewed.map((language) => (
          <PreviewBlock
            key={language}
            locale={language}
            // What has nothing of its own is sent with the English lines.
            signature={
              (written[language] ?? '').trim() === '' ? draft.en : (written[language] ?? '')
            }
            values={previewValues(profile.data, language, brand?.name)}
          />
        ))}
      </Box>
    </Box>
  );
}

/** The end of a reply in one language, drawn in that language whatever the screen's is. */
function PreviewBlock({
  locale,
  signature,
  values,
}: {
  readonly locale: CustomerLocale;
  readonly signature: string;
  readonly values: ReadonlyMap<string, string>;
}): ReactNode {
  const t = useT();
  const { i18n } = useTranslation();
  const tokens = useSemanticTokens();
  const sample = i18n.getFixedT(staffLocaleOf(locale), 'me');
  const signatureLines = lines(renderSignature(signature, values));

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {locale === 'en' || locale === 'ar'
          ? t(`me:signature.${locale}`)
          : t(`common:translated.language.${locale}`)}
      </Typography>
      <Box
        dir={LOCALE_REGISTRY[locale].dir}
        lang={locale}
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
        <Typography variant="body2">{sample('signature.sampleGreeting')}</Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {sample('signature.sampleBody')}
        </Typography>
        {signatureLines.length === 0 ? null : (
          <Box
            sx={{
              paddingBlockStart: 2,
              borderBlockStart: `1px solid ${tokens['border.default']}`,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {signatureLines.map((line, index) => (
              <Typography
                // Lines of one signature never reorder while it is shown.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above.
                key={index}
                variant="body2"
                sx={index === 0 ? { fontWeight: 500 } : { color: 'text.secondary' }}
              >
                {line}
              </Typography>
            ))}
          </Box>
        )}
      </Box>
    </Box>
  );
}
