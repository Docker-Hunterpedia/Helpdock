import { LOCALE_REGISTRY } from '@helpdock/i18n';
import type { HcLocale, HcVersion } from '@helpdock/schemas';
import { Box, Button, Typography } from '@mui/material';
import { Check, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { useContentLanguageName } from '../content-language.js';

/**
 * The Language section of the editor's panel
 * (`Admin/HelpCenter-ArticleLanguages`): two languages are two buttons, as they
 * always were; more are one row each, the default first, with its state. A
 * version in a language the brand has stopped is not a row to write in, and is
 * reached from a line under them, because it stays editable (DOMAIN-RULES §5.1).
 */
export interface LanguageSectionProps {
  /** The language being edited. */
  readonly locale: HcLocale;
  readonly defaultLocale: HcLocale;
  /** The brand's enabled languages, the default first. */
  readonly languages: readonly HcLocale[];
  readonly listedLanguages: readonly HcLocale[];
  readonly versions: readonly HcVersion[];
  onLocale(locale: HcLocale): void;
}

export function LanguageSection(props: LanguageSectionProps): ReactNode {
  const t = useT();
  const name = useContentLanguageName();
  const rows = props.languages.length > 2;
  const note = rows ? rowsNote(props, name, t) : twoLanguageNote(props, name, t);
  const stopped = props.versions.filter((row) => !props.languages.includes(row.locale));

  return (
    <>
      <Box
        role="group"
        aria-label={t('helpCenter:panel.language.group')}
        sx={{ display: 'flex', flexDirection: rows ? 'column' : 'row', gap: rows ? 1 : 2 }}
      >
        {(rows ? props.languages : props.listedLanguages).map((candidate) => (
          <LanguageButton
            key={candidate}
            locale={candidate}
            row={rows}
            pressed={candidate === props.locale}
            version={props.versions.find((version) => version.locale === candidate)}
            onClick={() => {
              props.onLocale(candidate);
            }}
          />
        ))}
      </Box>
      {note === null ? null : <Caption>{note}</Caption>}
      {stopped.map(({ locale }) => (
        <Box
          key={locale}
          sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
        >
          <Caption>{t('helpCenter:panel.language.stopped', { language: name(locale) })}</Caption>
          {locale === props.locale ? null : (
            <Button
              size="small"
              variant="text"
              onClick={() => {
                props.onLocale(locale);
              }}
            >
              {t('helpCenter:panel.language.openStopped', { language: name(locale) })}
            </Button>
          )}
        </Box>
      ))}
    </>
  );
}

function Caption({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 400 }}>
      {children}
    </Typography>
  );
}

type Name = (locale: HcLocale) => string;
type Translate = ReturnType<typeof useT>;

/**
 * Under two buttons: what starting a version does, the direction of Arabic, or
 * who reads this one while the other waits.
 */
const twoLanguageNote = (
  { locale, defaultLocale, languages, versions }: LanguageSectionProps,
  name: Name,
  t: Translate,
): string | null => {
  const version = versions.find((row) => row.locale === locale);
  if (version === undefined) {
    return t('helpCenter:panel.language.missing', {
      language: name(locale),
      fallback: name(defaultLocale),
    });
  }
  if (locale === 'ar') {
    return t('helpCenter:panel.language.rtl');
  }
  const waiting = versions.find(
    (row) => row.locale !== locale && row.status !== 'published' && languages.includes(row.locale),
  );
  return waiting !== undefined && version.status === 'published'
    ? t('helpCenter:panel.language.fallback', {
        language: name(waiting.locale),
        fallback: name(locale),
      })
    : null;
};

/** Under the rows: the draft customers wait for, else that some are not written. */
const rowsNote = (
  { locale, defaultLocale, languages, versions }: LanguageSectionProps,
  name: Name,
  t: Translate,
): string | null => {
  const others = languages.filter((language) => language !== defaultLocale);
  const drafts = versions.filter(
    (row) => row.status !== 'published' && others.includes(row.locale),
  );
  const draft = drafts.find((row) => row.locale === locale) ?? drafts[0];
  if (draft !== undefined) {
    return t('helpCenter:panel.language.waiting', {
      language: name(draft.locale),
      fallback: name(defaultLocale),
    });
  }
  return others.some((language) => !versions.some((row) => row.locale === language))
    ? t('helpCenter:panel.language.notWrittenNote', { fallback: name(defaultLocale) })
    : null;
};

function LanguageButton({
  locale,
  row,
  pressed,
  version,
  onClick,
}: {
  readonly locale: HcLocale;
  /** A full-width row, rather than one of two buttons. */
  readonly row: boolean;
  readonly pressed: boolean;
  readonly version: HcVersion | undefined;
  onClick(): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const unwritten = version === undefined;
  return (
    <Button
      variant="outlined"
      aria-pressed={pressed}
      onClick={onClick}
      sx={{
        flex: row ? 'none' : 1,
        height: 'auto',
        minHeight: row ? 36 : 48,
        flexDirection: row ? 'row' : 'column',
        alignItems: row ? 'center' : 'flex-start',
        justifyContent: row ? 'flex-start' : 'center',
        gap: row ? 2 : 0,
        paddingBlock: 1,
        borderStyle: row && unwritten ? 'dashed' : 'solid',
        borderColor: pressed ? tokens['action.primary'] : tokens['border.strong'],
        backgroundColor: pressed ? tokens['action.primary.tint'] : 'transparent',
        color: 'text.primary',
      }}
    >
      {row && pressed ? <Check size={14} aria-hidden="true" /> : null}
      {row && unwritten && !pressed ? <Plus size={14} aria-hidden="true" /> : null}
      <Box component="span" lang={locale} sx={{ fontWeight: 500 }}>
        {LOCALE_REGISTRY[locale].nativeName}
      </Box>
      <Box
        component="span"
        sx={{
          marginInlineStart: row ? 'auto' : 0,
          fontSize: 12,
          lineHeight: '16px',
          color: 'text.secondary',
          fontWeight: 400,
        }}
      >
        {version === undefined
          ? t('helpCenter:panel.language.notWritten')
          : t(`helpCenter:status.${version.status}`)}
      </Box>
    </Button>
  );
}
