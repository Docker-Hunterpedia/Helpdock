import type { BrandLanguage, BrandLanguages } from '@helpdock/schemas';
import {
  Box,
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
  cell(language: BrandLanguage): ReactNode;
}

export interface LanguageActions {
  onMakeDefault(language: BrandLanguage): void;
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

  // A list, so that a column (M17-10's "Texts you wrote") is one entry here.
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

  const menuOf = (language: BrandLanguage): MenuAction[] => {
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
