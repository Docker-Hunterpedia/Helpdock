import type { CustomerLocale } from '@helpdock/i18n';
import type { BrandLanguage } from '@helpdock/schemas';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { visuallyHidden } from '../../../ui/visually-hidden.ts';
import { CompletenessBadge, LanguageName } from './language-label.tsx';

/**
 * The "Add languages" dialog of `Admin/Brand-Languages`. Mounted only while
 * open, so it always starts with nothing ticked.
 */
export function AddLanguagesDialog({
  available,
  busy,
  onAdd,
  onClose,
}: {
  readonly available: readonly BrandLanguage[];
  readonly busy: boolean;
  onAdd(locales: readonly CustomerLocale[]): void;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const [picked, setPicked] = useState<readonly CustomerLocale[]>([]);
  const none = available.length === 0;

  const toggle = (locale: CustomerLocale): void => {
    setPicked(
      picked.includes(locale) ? picked.filter((one) => one !== locale) : [...picked, locale],
    );
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (picked.length > 0) {
      onAdd(picked);
    }
  };

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      maxWidth="xs"
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: 440, borderRadius: '10px' } } }}
    >
      <Box component="form" noValidate onSubmit={submit}>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>
          {t('brand:languages.addDialog.title')}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t(none ? 'brand:languages.addDialog.none' : 'brand:languages.addDialog.lead')}
          </Typography>
          {none ? null : (
            <Box
              component="fieldset"
              sx={{
                border: 0,
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              <Box component="legend" sx={visuallyHidden}>
                {t('brand:languages.addDialog.list')}
              </Box>
              {available.map((language) => {
                const checked = picked.includes(language.locale);

                return (
                  <Box
                    key={language.locale}
                    component="label"
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 3,
                      paddingBlock: 2,
                      paddingInline: 3,
                      borderRadius: '6px',
                      border: `1px solid ${tokens[checked ? 'action.primary' : 'border.default']}`,
                      backgroundColor: checked ? tokens['action.primary.tint'] : 'transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={busy}
                      onChange={() => toggle(language.locale)}
                      sx={{ padding: 0 }}
                    />
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      <LanguageName locale={language.locale} />
                    </Box>
                    <CompletenessBadge language={language} />
                  </Box>
                );
              })}
            </Box>
          )}
          {available.some((language) => language.beta) ? (
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('brand:languages.addDialog.betaNote')}
            </Typography>
          ) : null}
        </DialogContent>
        <DialogActions sx={{ padding: 4, gap: 2 }}>
          {none ? (
            <Button variant="outlined" color="inherit" onClick={onClose}>
              {t('brand:languages.addDialog.close')}
            </Button>
          ) : (
            <>
              <Button variant="text" onClick={onClose} disabled={busy}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="contained" disabled={busy || picked.length === 0}>
                {picked.length === 0
                  ? t('brand:languages.addDialog.submit')
                  : t('brand:languages.addDialog.submitCount', { count: picked.length })}
              </Button>
            </>
          )}
        </DialogActions>
      </Box>
    </Dialog>
  );
}
