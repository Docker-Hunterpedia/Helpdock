import { type CustomerLocale, LOCALE_REGISTRY } from '@helpdock/i18n';
import { HC_LINKS_MAX, type HcLink, type HcLinks } from '@helpdock/schemas';
import { monoFontStyle } from '@helpdock/ui';
import { Box, Button, IconButton, TextField, Typography } from '@mui/material';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { LanguageTabs } from '../../../ui/translated-field.tsx';
import { languageLayout } from '../../../ui/translated-value.js';
import { useBrandTextLanguages } from '../../../ui/use-brand-text-languages.js';
import { SectionCard } from '../../admin/channels/section-card.tsx';
import { useHelpCenter, useReaderLocale } from '../use-help-center.js';
import { EMPTY_LINK, labelOf, linkName, linksValid, moved, withLabel } from './site-draft.js';
import { useSiteSave } from './use-site.js';

type Place = keyof HcLinks;

import { isDirty } from '../../../ui/dirty.js';
import { visuallyHidden } from '../../../ui/visually-hidden.js';

/**
 * "Header and footer links" (M5-06, `Admin/HelpCenter-Settings`): two ordered
 * tables of links, each a label per language and an address. A row moves with
 * ArrowUp / ArrowDown on its handle.
 */
export function LinksCard({
  links,
  canManage,
}: {
  readonly links: HcLinks;
  readonly canManage: boolean;
}): ReactNode {
  const t = useT();
  const id = useId();
  const { api } = useHelpCenter();
  const [draft, setDraft] = useState<HcLinks>(links);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setDraft(links);
    setTried(false);
  }, [links]);

  const brand = useBrandTextLanguages();
  // A link needs an English or an Arabic label, so a brand with neither still gets English.
  const needsEnglish = !brand.languages.some((language) => language === 'en' || language === 'ar');
  const layout = languageLayout(
    needsEnglish ? ['en', ...brand.languages] : brand.languages,
    brand.defaultLanguage,
  );
  const tabbed = layout.mode === 'tabs';
  const [picked, setPicked] = useState<CustomerLocale | undefined>(brand.initialLanguage);
  const shown =
    picked !== undefined && layout.languages.includes(picked) ? picked : brand.defaultLanguage;
  const columnLanguages = tabbed ? [shown] : layout.languages;
  const save = useSiteSave(api.saveLinks.bind(api), (site, result: HcLinks) => ({
    ...site,
    links: result,
  }));
  const valid = linksValid(draft);

  const setRows = (place: Place, rows: HcLink[]): void => {
    setDraft({ ...draft, [place]: rows });
  };

  const dirty = isDirty(draft, links);

  return (
    <SectionCard
      id={`${id}-links`}
      heading={t('helpCenter:site.links.heading')}
      caption={t('helpCenter:site.links.caption')}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        setTried(true);
        if (valid) {
          save.mutate(draft);
          return;
        }
        // The label a link lacks may sit under a tab that is not open.
        const nameless = [...draft.header, ...draft.footer].some(
          (link) => link.labelEn.trim() === '' && link.labelAr.trim() === '',
        );
        if (tabbed && nameless) {
          setPicked(layout.languages.includes('en') ? 'en' : 'ar');
        }
      }}
      {...(canManage
        ? {
            footer: (
              <>
                <Button
                  variant="text"
                  disabled={save.isPending || !dirty}
                  onClick={() => setDraft(links)}
                >
                  {t('helpCenter:settings.discard')}
                </Button>
                <Button type="submit" variant="contained" disabled={save.isPending || !dirty}>
                  {t('helpCenter:settings.save')}
                </Button>
              </>
            ),
          }
        : {})}
    >
      {tabbed ? (
        <LanguageTabs
          languages={layout.languages}
          shown={shown}
          onPick={setPicked}
          label={t('common:translated.tabsFor', { field: t('helpCenter:site.links.heading') })}
          isEmpty={(language) =>
            [...draft.header, ...draft.footer].every((link) => labelOf(link, language) === '')
          }
          hasError={() => false}
          tabId={(language) => `${id}-tab-${language}`}
          panelId={`${id}-panel`}
        />
      ) : null}
      <Box
        {...(tabbed
          ? { role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-tab-${shown}` }
          : {})}
        sx={tabbed ? { display: 'flex', flexDirection: 'column', gap: 4 } : { display: 'contents' }}
      >
        {(['header', 'footer'] as const).map((place) => (
          <LinkTable
            key={place}
            place={place}
            languages={columnLanguages}
            fallback={brand.defaultLanguage}
            tabbed={tabbed}
            rows={draft[place]}
            canManage={canManage}
            onChange={(rows) => setRows(place, rows)}
          />
        ))}
      </Box>
      {tried && !valid ? (
        <Typography role="alert" variant="caption" sx={{ color: 'error.main' }}>
          {t('helpCenter:site.links.invalid')}
        </Typography>
      ) : null}
    </SectionCard>
  );
}

function LinkTable({
  place,
  rows,
  languages,
  fallback,
  tabbed,
  canManage,
  onChange,
}: {
  readonly place: Place;
  /** A label column each; with tabs, the one the tab names. */
  readonly languages: readonly CustomerLocale[];
  /** With tabs, whose label an empty box shows, as the help center does. */
  readonly fallback: CustomerLocale;
  readonly tabbed: boolean;
  readonly rows: readonly HcLink[];
  readonly canManage: boolean;
  readonly onChange: (rows: HcLink[]) => void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const reader = useReaderLocale();
  const headingId = useId();
  const labelColumns = languages.map(() => 'minmax(0, 1fr)').join(' ');
  const columns = canManage
    ? `32px ${labelColumns} minmax(0, 1.4fr) 32px`
    : `${labelColumns} minmax(0, 1.4fr)`;
  const heading = (language: CustomerLocale): string => {
    if (tabbed) {
      return t('helpCenter:site.links.label');
    }
    if (language === 'en' || language === 'ar') {
      return t(
        language === 'en' ? 'helpCenter:site.links.english' : 'helpCenter:site.links.arabic',
      );
    }
    return t(`common:translated.language.${language}`);
  };
  const inputLabel = (language: CustomerLocale, name: string): string => {
    if (language === 'en' || language === 'ar') {
      return t(
        language === 'en'
          ? 'helpCenter:site.links.englishLabel'
          : 'helpCenter:site.links.arabicLabel',
        { name },
      );
    }
    return t('helpCenter:site.links.languageLabel', {
      name,
      language: t(`common:translated.language.${language}`),
    });
  };

  const update = (index: number, patch: Partial<HcLink>): void => {
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  };
  const cell = { display: 'flex', alignItems: 'center', minWidth: 0 } as const;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Typography id={headingId} component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>
        {t(`helpCenter:site.links.${place}`)}
      </Typography>
      <Box
        role="table"
        aria-labelledby={headingId}
        sx={{
          borderRadius: '6px',
          border: `1px solid ${tokens['border.default']}`,
          overflow: 'hidden',
          fontSize: 13,
        }}
      >
        <Box
          role="row"
          sx={{
            display: 'grid',
            gridTemplateColumns: columns,
            gap: 2,
            paddingInline: 2,
            minHeight: 32,
            alignItems: 'center',
            backgroundColor: tokens['bg.muted'],
            fontWeight: 500,
          }}
        >
          {canManage ? (
            <Box role="columnheader">
              {/* Hidden text in a visible cell: an absolutely positioned header
                  would leave the grid and push the others one column left. */}
              <Box component="span" sx={visuallyHidden}>
                {t('helpCenter:site.links.order')}
              </Box>
            </Box>
          ) : null}
          {languages.map((language) => (
            <Box role="columnheader" key={language}>
              {heading(language)}
            </Box>
          ))}
          <Box role="columnheader">{t('helpCenter:site.links.address')}</Box>
          {canManage ? (
            <Box role="columnheader">
              {/* Hidden text in a visible cell: an absolutely positioned header
                  would leave the grid and push the others one column left. */}
              <Box component="span" sx={visuallyHidden}>
                {t('helpCenter:site.links.removeColumn')}
              </Box>
            </Box>
          ) : null}
        </Box>
        {rows.map((row, index) => {
          const name = linkName(row, reader, t('helpCenter:site.links.untitled'));
          return (
            <Box
              role="row"
              // Rows have no id of their own; their position is what they are.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above.
              key={index}
              sx={{
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 2,
                paddingInline: 2,
                paddingBlock: 2,
                borderBlockStart: `1px solid ${tokens['bg.muted']}`,
              }}
            >
              {canManage ? (
                <Box role="cell" sx={cell}>
                  <IconButton
                    size="small"
                    aria-label={t('helpCenter:site.links.move', { name })}
                    onKeyDown={(event: KeyboardEvent) => {
                      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                        event.preventDefault();
                        onChange(moved(rows, index, event.key === 'ArrowUp' ? -1 : 1));
                      }
                    }}
                    sx={{ width: 28, height: 28 }}
                  >
                    <GripVertical size={14} aria-hidden="true" />
                  </IconButton>
                </Box>
              ) : null}
              {languages.map((language) => (
                <Box role="cell" sx={cell} key={language}>
                  <TextField
                    size="small"
                    fullWidth
                    value={labelOf(row, language)}
                    placeholder={tabbed ? labelOf(row, fallback) : undefined}
                    disabled={!canManage}
                    onChange={(event) =>
                      update(index, withLabel(row, language, event.target.value))
                    }
                    slotProps={{
                      htmlInput: {
                        'aria-label': inputLabel(language, name),
                        lang: language,
                        dir: LOCALE_REGISTRY[language].dir,
                        maxLength: 60,
                      },
                    }}
                  />
                </Box>
              ))}
              <Box role="cell" sx={cell}>
                <TextField
                  size="small"
                  fullWidth
                  type="url"
                  value={row.url}
                  disabled={!canManage}
                  onChange={(event) => update(index, { url: event.target.value })}
                  slotProps={{
                    htmlInput: {
                      'aria-label': t('helpCenter:site.links.addressLabel', { name }),
                      dir: 'ltr',
                      spellCheck: false,
                    },
                  }}
                  sx={{ '& input': { ...monoFontStyle, fontSize: 13 } }}
                />
              </Box>
              {canManage ? (
                <Box role="cell" sx={cell}>
                  <IconButton
                    size="small"
                    aria-label={t('helpCenter:site.links.remove', { name })}
                    onClick={() => onChange(rows.filter((_row, at) => at !== index))}
                    sx={{ width: 28, height: 28 }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </IconButton>
                </Box>
              ) : null}
            </Box>
          );
        })}
      </Box>
      {canManage && rows.length < HC_LINKS_MAX ? (
        <Button
          size="small"
          variant="text"
          startIcon={<Plus size={16} aria-hidden="true" />}
          onClick={() => onChange([...rows, EMPTY_LINK])}
          sx={{ alignSelf: 'flex-start' }}
        >
          {t('helpCenter:site.links.add')}
        </Button>
      ) : null}
    </Box>
  );
}
