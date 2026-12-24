import type {
  Account,
  ContactDetail,
  ContactIdentityInput,
  ContactIdentityKind,
} from '@helpdock/schemas';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
} from '@mui/material';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { ContactForm, type ContactFormValue, TYPEABLE_KINDS } from './contact-form.tsx';
import { useChannelLabel } from './use-contact-wording.js';

/**
 * The forms the contact screens open: a contact, an identifier and an account.
 *
 * Each is a controlled `<form>` inside a DESIGN §6.4 dialog, so `Enter` submits
 * and `Esc` closes, and each resets from its props every time it opens — a
 * dialog that remembers what was typed into it last time is a dialog that saves
 * the wrong thing.
 *
 * No field carries MUI's `required`, because it renders an asterisk and DESIGN
 * §6.1 bans one. What a form cannot do without, it refuses to submit: the
 * primary stays disabled until the name is there, which says the same thing
 * without a glyph nobody reads out.
 */

export type { ContactFormValue } from './contact-form.tsx';

export function ContactDialog({
  open,
  ...form
}: {
  readonly open: boolean;
  /** Null for the create form. */
  readonly contact: ContactDetail | null;
  readonly accounts: readonly Account[];
  readonly busy: boolean;
  onClose(): void;
  onSubmit(value: ContactFormValue): void;
}): ReactNode {
  return (
    <Dialog
      open={open}
      onClose={form.onClose}
      maxWidth={false}
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: 720 } } }}
    >
      <ContactForm key={form.contact?.id ?? 'new'} {...form} />
    </Dialog>
  );
}

export function IdentityDialog({
  open,
  busy,
  onClose,
  onSubmit,
}: {
  readonly open: boolean;
  readonly busy: boolean;
  onClose(): void;
  onSubmit(value: ContactIdentityInput): void;
}): ReactNode {
  const t = useT();
  const channelLabel = useChannelLabel();
  const fieldId = useId();
  const [kind, setKind] = useState<ContactIdentityKind>('email');
  const [value, setValue] = useState('');

  return (
    <Dialog
      open={open}
      onClose={() => {
        setValue('');
        onClose();
      }}
      maxWidth="xs"
      fullWidth
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit({ kind, value: value.trim() });
          setValue('');
        }}
      >
        <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>
          {t('contacts:identity.add')}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4, paddingBlock: 2 }}>
          <TextField
            id={`${fieldId}-kind`}
            select
            label={t('contacts:identity.kindLabel')}
            value={kind}
            size="small"
            onChange={(event) => {
              setKind(event.target.value as ContactIdentityKind);
            }}
          >
            {TYPEABLE_KINDS.map((option) => (
              <MenuItem key={option} value={option}>
                {channelLabel(option)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            id={`${fieldId}-value`}
            label={t('contacts:identity.valueLabel')}
            value={value}
            size="small"
            helperText={t('contacts:identity.hint')}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
        </DialogContent>
        <DialogActions sx={{ padding: 4, gap: 2 }}>
          <Button
            variant="text"
            onClick={() => {
              setValue('');
              onClose();
            }}
            disabled={busy}
          >
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" variant="contained" disabled={busy || value.trim() === ''}>
            {t('contacts:identity.add')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export interface AccountFormValue {
  readonly name: string;
  readonly domain: string | null;
}

export function AccountDialog({
  open,
  account,
  busy,
  onClose,
  onSubmit,
}: {
  readonly open: boolean;
  readonly account: Account | null;
  readonly busy: boolean;
  onClose(): void;
  onSubmit(value: AccountFormValue): void;
}): ReactNode {
  const t = useT();
  const fieldId = useId();
  const [name, setName] = useState(account?.name ?? '');
  const [domain, setDomain] = useState(account?.domain ?? '');
  const [key, setKey] = useState(account?.id ?? 'new');

  const identity = account?.id ?? 'new';
  if (open && key !== identity) {
    setKey(identity);
    setName(account?.name ?? '');
    setDomain(account?.domain ?? '');
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit({ name: name.trim(), domain: domain.trim() === '' ? null : domain.trim() });
        }}
      >
        <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>
          {account === null
            ? t('contacts:dialog.accountCreateTitle')
            : t('contacts:dialog.accountEditTitle', { name: account.name })}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4, paddingBlock: 2 }}>
          <TextField
            id={`${fieldId}-name`}
            label={t('contacts:dialog.accountNameLabel')}
            value={name}
            size="small"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <TextField
            id={`${fieldId}-domain`}
            label={t('contacts:dialog.accountDomainLabel')}
            value={domain}
            size="small"
            helperText={t('contacts:dialog.accountDomainHint')}
            onChange={(event) => {
              setDomain(event.target.value);
            }}
          />
        </DialogContent>
        <DialogActions sx={{ padding: 4, gap: 2 }}>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" variant="contained" disabled={busy || name.trim() === ''}>
            {account === null
              ? t('contacts:dialog.accountCreateSubmit')
              : t('contacts:dialog.accountEditSubmit')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
