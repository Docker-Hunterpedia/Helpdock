import {
  CUSTOMER_ID_LABEL_MAX,
  type CustomerIdLabel,
  type CustomerIdLabelUpdateRequest,
} from '@helpdock/schemas';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { Field } from '../../../ui/field.tsx';

/**
 * The brand's own name for "Customer id" (M23-02): a name per language, and
 * both left empty goes back to the default. The field, its values, imports and
 * the API keep `external_id`.
 */
export function CustomerIdDialog({
  open,
  label,
  busy,
  onClose,
  onSubmit,
}: {
  readonly open: boolean;
  readonly label: CustomerIdLabel;
  readonly busy: boolean;
  onClose(): void;
  onSubmit(value: CustomerIdLabelUpdateRequest): void;
}): ReactNode {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <RenameForm label={label} busy={busy} onClose={onClose} onSubmit={onSubmit} />
    </Dialog>
  );
}

/** Mounted on open, so it starts from the stored names. */
function RenameForm({
  label,
  busy,
  onClose,
  onSubmit,
}: {
  readonly label: CustomerIdLabel;
  readonly busy: boolean;
  onClose(): void;
  onSubmit(value: CustomerIdLabelUpdateRequest): void;
}): ReactNode {
  const t = useT();
  const id = useId();
  const [en, setEn] = useState(label.en ?? '');
  const [ar, setAr] = useState(label.ar ?? '');

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ en: en.trim() || null, ar: ar.trim() || null });
      }}
    >
      <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('ticketing:customFields.customerId.title')}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('ticketing:customFields.customerId.body')}
        </Typography>
        <Field id={`${id}-en`} label={t('ticketing:customFields.customerId.en')}>
          <TextField
            id={`${id}-en`}
            size="small"
            value={en}
            onChange={(event) => {
              setEn(event.target.value);
            }}
            slotProps={{ htmlInput: { maxLength: CUSTOMER_ID_LABEL_MAX, dir: 'ltr', lang: 'en' } }}
          />
        </Field>
        <Field id={`${id}-ar`} label={t('ticketing:customFields.customerId.ar')}>
          <TextField
            id={`${id}-ar`}
            size="small"
            value={ar}
            onChange={(event) => {
              setAr(event.target.value);
            }}
            slotProps={{ htmlInput: { maxLength: CUSTOMER_ID_LABEL_MAX, dir: 'rtl', lang: 'ar' } }}
          />
        </Field>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('ticketing:customFields.customerId.hint')}
        </Typography>
      </DialogContent>
      <DialogActions sx={{ padding: 4, gap: 2 }}>
        <Button variant="text" onClick={onClose} disabled={busy}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" variant="contained" disabled={busy}>
          {t('ticketing:customFields.editor.save')}
        </Button>
      </DialogActions>
    </form>
  );
}
