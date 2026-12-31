import type { HcArticleStatus, HcLocale, HcVisibility } from '@helpdock/schemas';
import { monoFontStyle } from '@helpdock/ui';
import { Box } from '@mui/material';
import { Globe, Lock, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { useSemanticTokens } from '../../app/tokens.js';
import { visuallyHidden } from '../../ui/visually-hidden.js';
import { useContentLanguageName } from './content-language.js';

/**
 * The three marks of an article row (DESIGN §6.2): its status as a
 * StatusBadge-shaped pill, its visibility as an icon and a word, and a
 * LanguageChip per locale — dashed when that translation does not exist, so
 * missing Arabic is visible at a glance and named for a screen reader.
 */

export function ArticleStatusBadge({
  status,
  scheduledLabel,
}: {
  readonly status: HcArticleStatus;
  /** "Scheduled · 1 Oct 09:00", when the status is `scheduled`. */
  readonly scheduledLabel?: string | undefined;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const tone = {
    published: {
      background: tokens['status.success.tint'],
      color: tokens['status.success.text'],
      dot: tokens['status.success'],
      border: 'transparent',
    },
    scheduled: {
      background: tokens['status.info.tint'],
      color: tokens['status.info.text'],
      dot: tokens['status.info'],
      border: 'transparent',
    },
    draft: {
      background: tokens['bg.muted'],
      color: tokens['text.secondary'],
      dot: tokens['text.secondary'],
      border: 'transparent',
    },
    archived: {
      background: tokens['bg.surface'],
      color: tokens['text.secondary'],
      dot: tokens['text.secondary'],
      border: tokens['border.strong'],
    },
  }[status];

  return (
    <Box
      component="span"
      sx={{
        height: 22,
        paddingInline: 2,
        borderRadius: '999px',
        border: `1px solid ${tone.border}`,
        backgroundColor: tone.background,
        color: tone.color,
        fontSize: 12,
        fontWeight: 500,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        whiteSpace: 'nowrap',
      }}
    >
      <Box
        component="span"
        aria-hidden="true"
        sx={{ width: 6, height: 6, borderRadius: '999px', backgroundColor: tone.dot }}
      />
      {status === 'scheduled' && scheduledLabel !== undefined
        ? scheduledLabel
        : t(`helpCenter:status.${status}`)}
    </Box>
  );
}

export function VisibilityLabel({ visibility }: { readonly visibility: HcVisibility }): ReactNode {
  const t = useT();
  const Icon = visibility === 'public' ? Globe : Lock;
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        color: visibility === 'public' ? 'text.secondary' : 'text.primary',
      }}
    >
      <Icon size={14} aria-hidden="true" />
      {t(`helpCenter:visibility.${visibility}`)}
    </Box>
  );
}

export function LanguageChip({
  locale,
  present,
}: {
  readonly locale: HcLocale;
  readonly present: boolean;
}): ReactNode {
  const t = useT();
  const name = useContentLanguageName();
  const label = present
    ? name(locale)
    : locale === 'en' || locale === 'ar'
      ? t(`helpCenter:languages.missing.${locale}`)
      : t('helpCenter:languages.missingNamed', { language: name(locale) });
  return (
    <ChipBox dashed={!present}>
      <Box component="span" sx={visuallyHidden}>
        {label}{' '}
      </Box>
      {present ? null : <Plus size={10} aria-hidden="true" />}
      <span aria-hidden="true">{locale}</span>
    </ChipBox>
  );
}

/** One chip for several languages: "2 missing", or "+3" past the row's limit. */
export function LanguageCountChip({
  kind,
  locales,
}: {
  readonly kind: 'missing' | 'more';
  readonly locales: readonly HcLocale[];
}): ReactNode {
  const t = useT();
  const name = useContentLanguageName();
  const languages = locales.map(name).join(t('helpCenter:list.listSeparator'));
  return (
    <ChipBox dashed={kind === 'missing'}>
      <Box component="span" sx={visuallyHidden}>
        {t(kind === 'missing' ? 'helpCenter:list.missingList' : 'helpCenter:list.moreList', {
          languages,
        })}
      </Box>
      <span aria-hidden="true">
        {kind === 'missing'
          ? t('helpCenter:list.missingCount', { n: locales.length })
          : `+${String(locales.length)}`}
      </span>
    </ChipBox>
  );
}

function ChipBox({
  dashed,
  children,
}: {
  readonly dashed: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();
  return (
    <Box
      component="span"
      sx={{
        height: 20,
        paddingInline: '6px',
        borderRadius: '6px',
        border: `1px ${dashed ? 'dashed' : 'solid'} ${dashed ? tokens['border.strong'] : tokens['border.default']}`,
        backgroundColor: dashed ? 'transparent' : tokens['bg.muted'],
        color: dashed ? 'text.secondary' : 'text.primary',
        ...monoFontStyle,
        fontSize: 12,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </Box>
  );
}
