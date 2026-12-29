import { type Connection, type ConnectionErrorCode, zidTokenSchema } from '@helpdock/schemas';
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
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { TextInput } from './fields.tsx';
import { useFieldMessages } from './forms.js';
import type { SetupProps } from './kinds.tsx';
import { problemKey } from './problem-key.js';
import { actionsSx, contentSx, dialogPaper, ShopConfirm, useAddShop } from './shop-confirm.tsx';

/**
 * "Connect Zid" (M24-05, the form of `Admin/Connection-Setup`): the client id
 * and secret of the merchant's private app and the three tokens Zid gave it,
 * checked by reading the store, then the store's name to confirm. Tokens the
 * store refuses are not kept.
 */

const GUIDE =
  'https://github.com/Docker-Hunterpedia/Helpdock/blob/main/docs/guides/connections.md#zid';

/** In the order Zid's token answer lists them, after the app's own two. */
const FIELDS = [
  'clientId',
  'clientSecret',
  'authorizationToken',
  'managerToken',
  'refreshToken',
] as const;
type Name = (typeof FIELDS)[number];

/** Failures that are about the app and its tokens; the rest are about reaching Zid. */
const ABOUT_THE_APP: ReadonlySet<ConnectionErrorCode> = new Set([
  'auth_failed',
  'key_can_write',
  'missing_access',
]);

const empty: Record<Name, string> = {
  clientId: '',
  clientSecret: '',
  authorizationToken: '',
  managerToken: '',
  refreshToken: '',
};

export function ZidSetup({ connection, onClose }: SetupProps): ReactNode {
  const [added, setAdded] = useState<Connection | null>(connection);
  const t = useT();
  const titleId = useId();

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth slotProps={dialogPaper}>
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.zid.title')}
      </DialogTitle>
      {added === null ? (
        <TokenForm onClose={onClose} onAdded={setAdded} />
      ) : (
        <ShopConfirm connection={added} onClose={onClose} onRejected={() => setAdded(null)} />
      )}
    </Dialog>
  );
}

function TokenForm({
  onClose,
  onAdded,
}: {
  onClose(): void;
  onAdded(connection: Connection): void;
}): ReactNode {
  const t = useT();
  const messages = useFieldMessages();
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<Partial<Record<Name, string>>>({});
  const [refused, setRefused] = useState<string | null>(null);

  const add = useAddShop({
    onAdded,
    onProblem: (problem) => {
      const message = t(problemKey('zid', problem));
      if (ABOUT_THE_APP.has(problem)) {
        setErrors({ authorizationToken: message });
      } else {
        setRefused(message);
      }
    },
    onError: (error) => setRefused(messages.refusal(error).message),
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const next: Partial<Record<Name, string>> = Object.fromEntries(
      FIELDS.filter((name) => !zidTokenSchema.safeParse(values[name]).success).map((name) => [
        name,
        t('connections:settings.zid.valueInvalid'),
      ]),
    );
    setErrors(next);
    setRefused(null);
    if (Object.keys(next).length === 0) {
      add.mutate({ kind: 'zid', ...values });
    }
  };

  return (
    <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
      <DialogContent sx={contentSx}>
        {refused === null ? null : <AlertBanner tone="danger">{refused}</AlertBanner>}
        <AlertBanner tone="info">{t('connections:settings.notTested')}</AlertBanner>
        {FIELDS.map((name) => (
          <TextInput
            key={name}
            label={t(`connections:settings.zid.${name}`)}
            value={values[name]}
            onChange={(value) => setValues((current) => ({ ...current, [name]: value }))}
            maxLength={8000}
            dir="ltr"
            mono
            masked={name !== 'clientId'}
            error={errors[name]}
          />
        ))}
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('connections:settings.zid.hint')}
        </Typography>
        <Link href={GUIDE} target="_blank" rel="noreferrer" variant="body2">
          {t('connections:settings.zid.guide')}
        </Link>
      </DialogContent>
      <DialogActions sx={actionsSx}>
        <Button variant="text" color="secondary" onClick={onClose} disabled={add.isPending}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" variant="contained" disabled={add.isPending}>
          {t('connections:settings.zid.check')}
        </Button>
      </DialogActions>
    </Box>
  );
}
