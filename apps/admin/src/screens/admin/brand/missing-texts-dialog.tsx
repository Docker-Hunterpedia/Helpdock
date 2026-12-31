import type { EnabledBrandLanguage } from '@helpdock/schemas';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Typography,
} from '@mui/material';
import { type ReactNode, useId } from 'react';
import { Link as RouterLink } from 'react-router';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { placeOf, writeItPath } from './missing-texts.js';

/** "Missing in French" (`Admin/Brand-Languages`): one row per kind, and where to write it. */
export function MissingTextsDialog({
  language,
  name,
  fallback,
  onClose,
}: {
  readonly language: EnabledBrandLanguage;
  /** The language's and the default language's names, in the reader's words. */
  readonly name: string;
  readonly fallback: string;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const id = useId();

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      aria-labelledby={`${id}-title`}
      slotProps={{ paper: { sx: { maxWidth: 440, borderRadius: '10px' } } }}
    >
      <DialogTitle id={`${id}-title`} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('brand:languages.missing.title', { language: name })}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('brand:languages.missing.body', { language: name, fallback })}
        </Typography>
        <Box component="ul" sx={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {language.missingTexts.map((text) => {
            const label = t(`brand:languages.missing.kinds.${text.kind}`, { count: text.count });
            return (
              <Box
                component="li"
                key={text.kind}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 3,
                  paddingBlock: 2,
                  borderBlockStart: `1px solid ${tokens['border.default']}`,
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="bodyStrong" component="p" sx={{ margin: 0 }}>
                    {label}
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    {t(`brand:languages.missing.places.${placeOf(text.kind)}`)}
                  </Typography>
                </Box>
                <Link
                  component={RouterLink}
                  to={writeItPath(text, language.locale)}
                  variant="body2"
                  aria-label={t('brand:languages.missing.writeLabel', { text: label })}
                  sx={{ flexShrink: 0, paddingBlock: 2 }}
                >
                  {t('brand:languages.missing.write')}
                </Link>
              </Box>
            );
          })}
        </Box>
      </DialogContent>
      <DialogActions sx={{ padding: 4 }}>
        <Button variant="outlined" color="secondary" onClick={onClose}>
          {t('common:actions.close')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
