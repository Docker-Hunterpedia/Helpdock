import type { BrandLanguage, BrandLanguages, EnabledBrandLanguage } from '@helpdock/schemas';
import {
  Box,
  Link,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from '@mui/material';
import type { ReactNode } from 'react';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { useSemanticTokens } from '../../../app/tokens.js';
import { ActionsMenu, type MenuAction } from '../../../ui/actions-menu.tsx';
import { visuallyHidden } from '../../../ui/visually-hidden.ts';
import { Pill } from '../../tickets/badges.tsx';
import { headCellSx } from '../developers/card.tsx';
import { CompletenessBadge, LanguageName } from './language-label.tsx';
import { languageName } from './language-names.ts';

interface Column {
  readonly key: string;
  readonly header: string;
  cell(language: EnabledBrandLanguage): ReactNode;
}

export interface LanguageActions {
  onMakeDefault(language: BrandLanguage): void;
  onShowMissing(language: EnabledBrandLanguage): void;
  onOpenArticles(language: BrandLanguage): void;
  onStop(language: BrandLanguage): void;
}

/** The languages a brand offers, one row each (`Admin/Brand-Languages`). */
export function LanguagesTable({
  languages,
  busy,
  actions,
}: {
  readonly languages: BrandLanguages;
  readonly busy: boolean;
  readonly actions: LanguageActions;
}): ReactNode {
  const t = useT();
  const { locale: ui } = usePreferences();
  const tokens = useSemanticTokens();
  const head = headCellSx(tokens);
  const { defaultLocale, totalArticles } = languages;

  const columns: readonly Column[] = [
    {
      key: 'language',
      header: t('brand:languages.table.language'),
      cell: (language) => (
        <LanguageName locale={language.locale} isDefault={language.locale === defaultLocale} />
      ),
    },
    {
      key: 'pages',
      header: t('brand:languages.table.pages'),
      cell: (language) => <CompletenessBadge language={language} />,
    },
    {
      key: 'texts',
      header: t('brand:languages.table.texts'),
      cell: (language) => {
        const { total, missing } = language.texts;
        if (total === 0) {
          return t('brand:languages.noTexts');
        }
        return missing === 0 ? (
          t('brand:languages.allTexts', { count: total })
        ) : (
          <Link
            component="button"
            type="button"
            variant="body2"
            aria-label={t('brand:languages.missingTextsFor', {
              count: missing,
              language: languageName(language.locale, ui),
            })}
            onClick={() => actions.onShowMissing(language)}
          >
            {t('brand:languages.missingCount', { count: missing })}
          </Link>
        );
      },
    },
    {
      key: 'articles',
      header: t('brand:languages.table.articles'),
      cell: ({ publishedArticles }) =>
        publishedArticles === totalArticles
          ? publishedArticles
          : t('brand:languages.articlesOf', {
              published: publishedArticles,
              total: totalArticles,
            }),
    },
    {
      key: 'ai',
      header: t('brand:languages.table.ai'),
      cell: ({ aiEvaluated }) => (
        <Pill tone={aiEvaluated ? 'success' : 'neutral'} dot>
          {t(aiEvaluated ? 'brand:languages.tested' : 'brand:languages.notTested')}
        </Pill>
      ),
    },
  ];

  const menuOf = (language: EnabledBrandLanguage): MenuAction[] => {
    const name = languageName(language.locale, ui);
    const isDefault = language.locale === defaultLocale;

    return [
      ...(isDefault
        ? []
        : [
            {
              id: 'default',
              label: t('brand:languages.menu.makeDefault'),
              onSelect: () => actions.onMakeDefault(language),
            },
          ]),
      ...(language.texts.missing === 0
        ? []
        : [
            {
              id: 'missing',
              label: t('brand:languages.menu.missing', { language: name }),
              detail: String(language.texts.missing),
              onSelect: () => actions.onShowMissing(language),
            },
          ]),
      {
        id: 'articles',
        label: t('brand:languages.menu.articles', { language: name }),
        detail: String(language.publishedArticles),
        onSelect: () => {
          actions.onOpenArticles(language);
        },
      },
      {
        id: 'stop',
        label: t('brand:languages.menu.stop', { language: name }),
        dividerBefore: true,
        ...(isDefault ? { unavailable: t('brand:languages.menu.stopDefault') } : {}),
        onSelect: () => actions.onStop(language),
      },
    ];
  };

  return (
    <TableContainer
      sx={{
        borderRadius: '10px',
        border: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      <Table size="small" aria-label={t('brand:languages.table.label')} sx={{ minWidth: 560 }}>
        <TableHead>
          <TableRow sx={{ height: 36, backgroundColor: tokens['bg.muted'] }}>
            {columns.map((column) => (
              <TableCell key={column.key} sx={head}>
                {column.header}
              </TableCell>
            ))}
            <TableCell sx={head}>
              <Box component="span" sx={visuallyHidden}>
                {t('brand:languages.table.actions')}
              </Box>
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {languages.enabled.map((language) => {
            const actionsLabel = t('brand:languages.actionsFor', {
              language: languageName(language.locale, ui),
            });

            return (
              <TableRow key={language.locale} sx={{ height: 60 }}>
                {columns.map((column) => (
                  <TableCell key={column.key}>{column.cell(language)}</TableCell>
                ))}
                <TableCell align="right">
                  <ActionsMenu
                    label={actionsLabel}
                    menuLabel={actionsLabel}
                    items={busy ? [] : menuOf(language)}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
