import type { CustomerLocale } from '@helpdock/i18n';
import type { BrandLanguage, BrandLanguages, EnabledBrandLanguage } from '@helpdock/schemas';
import { Box, Button, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { helpCenterRoute } from '../../../app/route-paths.js';
import { isAuthError } from '../../../auth/api.js';
import { currentBrand, useSession, useTicketingApi } from '../../../auth/session.tsx';
import { helpCenterKeys } from '../../../help-center/api.js';
import { PageHeader } from '../../../shell/page-header.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { ConfirmDialog } from '../../../ui/confirm-dialog.tsx';
import { LoadingSkeleton } from '../../../ui/loading-skeleton.tsx';
import { useToast } from '../../../ui/toasts.tsx';
import { AddLanguagesDialog } from './add-languages-dialog.tsx';
import { languageName } from './language-names.ts';
import { LanguagesTable } from './languages-table.tsx';
import { MissingTextsDialog } from './missing-texts-dialog.tsx';

/**
 * Brand › Languages (M17-01, `Admin/Brand-Languages`): the one list that decides
 * what customers can use, saved through `PATCH /api/brands/:brandId`.
 */

type Change =
  | { readonly kind: 'add'; readonly locales: readonly CustomerLocale[] }
  | { readonly kind: 'default'; readonly locale: CustomerLocale }
  | { readonly kind: 'stop'; readonly locale: CustomerLocale };

type Dialog =
  | { readonly kind: 'add' }
  | { readonly kind: 'missing'; readonly language: EnabledBrandLanguage }
  | { readonly kind: 'stop'; readonly language: BrandLanguage };

const localesOf = (languages: readonly BrandLanguage[]): CustomerLocale[] =>
  languages.map((language) => language.locale);

/**
 * Why the api refused `change`, read from the list as it is now: its answer
 * carries no reason code, and these are the three rules it can refuse by.
 */
const refusalOf = (
  change: Change,
  now: BrandLanguages,
): { key: 'isDefault' | 'stopped' | 'notOffered' | 'other'; locale?: CustomerLocale } => {
  const enabled = localesOf(now.enabled);

  if (change.kind === 'stop' && now.defaultLocale === change.locale) {
    return { key: 'isDefault', locale: change.locale };
  }
  if (change.kind === 'default' && !enabled.includes(change.locale)) {
    return { key: 'stopped', locale: change.locale };
  }
  if (change.kind === 'add') {
    const offered = [...enabled, ...localesOf(now.available)];
    const gone = change.locales.find((locale) => !offered.includes(locale));
    if (gone !== undefined) {
      return { key: 'notOffered', locale: gone };
    }
  }

  return { key: 'other' };
};

export function LanguagesTab(): ReactNode {
  const t = useT();
  const api = useTicketingApi();
  const brand = currentBrand(useSession());
  const { locale: ui } = usePreferences();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const languages = useQuery({
    queryKey: ['brand-languages', brand.id],
    queryFn: () => api.brandLanguages(brand.id),
  });

  const save = useMutation({
    mutationFn: async (change: Change) => {
      if (change.kind === 'default') {
        return api.updateBrand(brand.id, { defaultLocale: change.locale });
      }
      // The request carries the whole list, so it is built from the list as it
      // is now: a stale one would undo what another admin has just added.
      const current = localesOf((await api.brandLanguages(brand.id)).enabled);
      const enabledLocales =
        change.kind === 'add'
          ? [...new Set([...current, ...change.locales])]
          : current.filter((locale) => locale !== change.locale);

      return api.updateBrand(brand.id, { enabledLocales });
    },
    onSuccess: async (_brand, change) => {
      await Promise.all([
        languages.refetch(),
        queryClient.invalidateQueries({ queryKey: ['brand', brand.id] }),
        queryClient.invalidateQueries({ queryKey: helpCenterKeys.all(brand.id) }),
      ]);
      toast({
        tone: 'success',
        message:
          change.kind === 'add'
            ? t('brand:languages.toast.added', { count: change.locales.length })
            : t(`brand:languages.toast.${change.kind === 'stop' ? 'stopped' : 'default'}`, {
                language: languageName(change.locale, ui),
              }),
      });
      setDialog(null);
    },
    onError: async (error, change) => {
      setDialog(null);
      if (!isAuthError(error) || error.status !== 400) {
        toast({ tone: 'danger', message: t('brand:languages.toast.failed') });
        return;
      }
      const { data } = await languages.refetch();
      const refusal = data === undefined ? { key: 'other' as const } : refusalOf(change, data);
      toast({
        tone: 'danger',
        message: t(`brand:languages.refused.${refusal.key}`, {
          language: refusal.locale === undefined ? '' : languageName(refusal.locale, ui),
        }),
      });
    },
  });

  const data = languages.data;
  const stopping = dialog?.kind === 'stop' ? dialog.language : null;
  const stopName = stopping === null ? '' : languageName(stopping.locale, ui);
  const defaultName = data === undefined ? '' : languageName(data.defaultLocale, ui);

  return (
    <>
      <PageHeader
        title={t('brand:tabs.languages')}
        caption={t('brand:subtitles.languages')}
        action={
          <Button
            variant="contained"
            startIcon={<Plus size={16} aria-hidden="true" />}
            disabled={data === undefined || save.isPending}
            onClick={() => setDialog({ kind: 'add' })}
          >
            {t('brand:languages.add')}
          </Button>
        }
      />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {languages.isError ? (
          <AlertBanner tone="danger">{t('brand:languages.loadFailed')}</AlertBanner>
        ) : null}
        {languages.isPending ? <LoadingSkeleton rows={2} /> : null}
        {data === undefined ? null : (
          <>
            <LanguagesTable
              languages={data}
              busy={save.isPending}
              actions={{
                onMakeDefault: ({ locale }) => save.mutate({ kind: 'default', locale }),
                onShowMissing: (language) => setDialog({ kind: 'missing', language }),
                onOpenArticles: ({ locale }) =>
                  void navigate(`${helpCenterRoute('articles')}?missing=${locale}`),
                onStop: (language) => setDialog({ kind: 'stop', language }),
              }}
            />
            <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: 13 }}>
              {t('brand:languages.note.visitor', { language: defaultName })}
            </Typography>
            {data.enabled.every((language) => language.aiEvaluated) ? null : (
              <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: 13 }}>
                {t('brand:languages.note.notTested')}
              </Typography>
            )}
          </>
        )}
      </Box>

      {dialog?.kind === 'add' && data !== undefined ? (
        <AddLanguagesDialog
          available={data.available}
          busy={save.isPending}
          onAdd={(locales) => save.mutate({ kind: 'add', locales })}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'missing' ? (
        <MissingTextsDialog
          language={dialog.language}
          name={languageName(dialog.language.locale, ui)}
          fallback={defaultName}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <ConfirmDialog
        open={stopping !== null}
        title={t('brand:languages.stopDialog.title', { language: stopName })}
        body={t(
          stopping?.publishedArticles === 0
            ? 'brand:languages.stopDialog.bodyNoArticles'
            : 'brand:languages.stopDialog.body',
          {
            count: stopping?.publishedArticles ?? 0,
            language: stopName,
            fallback: defaultName,
          },
        )}
        confirmLabel={t('brand:languages.stopDialog.confirm', { language: stopName })}
        destructive
        busy={save.isPending}
        onClose={() => setDialog(null)}
        onConfirm={() => {
          if (stopping !== null) {
            save.mutate({ kind: 'stop', locale: stopping.locale });
          }
        }}
      />
    </>
  );
}
