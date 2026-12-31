import { type CustomerLocale, LOCALE_REGISTRY } from '@helpdock/i18n';
import type { BrandLanguage } from '@helpdock/schemas';
import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { Label } from '../../../ui/label.tsx';
import { Pill } from '../../tickets/badges.tsx';
import { languageName } from './language-names.ts';

/**
 * A language under its own name, with the name in the reader's language below
 * it where the two differ (`Admin/Brand-Languages`).
 */
export function LanguageName({
  locale,
  isDefault = false,
}: {
  readonly locale: CustomerLocale;
  readonly isDefault?: boolean;
}): ReactNode {
  const t = useT();
  const { locale: ui } = usePreferences();
  const native = LOCALE_REGISTRY[locale].nativeName;
  const translated = languageName(locale, ui);

  return (
    <Box component="span" sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <Typography component="span" lang={locale} sx={{ fontWeight: 500, fontSize: 14 }}>
          <bdi>{native}</bdi>
        </Typography>
        {isDefault ? <Label>{t('brand:languages.default')}</Label> : null}
      </Box>
      {translated === native ? null : (
        <Typography component="span" variant="caption" sx={{ color: 'text.secondary' }}>
          {translated}
        </Typography>
      )}
    </Box>
  );
}

/** Whether Helpdock's own words are all translated, or how far a beta language is. */
export function CompletenessBadge({ language }: { readonly language: BrandLanguage }): ReactNode {
  const t = useT();

  return (
    <Pill tone={language.beta ? 'warning' : 'success'} dot>
      {language.beta
        ? t('brand:languages.beta', { percent: language.completeness })
        : t('brand:languages.complete')}
    </Pill>
  );
}
