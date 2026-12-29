import {
  type Connection,
  type ConnectionErrorCode,
  type SallaAddress,
  sallaCredentialSchema,
} from '@helpdock/schemas';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { LoadingSkeleton } from '../../../ui/loading-skeleton.tsx';
import { StepTrail } from '../../../ui/step-trail.tsx';
import { visuallyHidden } from '../../../ui/visually-hidden.js';
import { SecretInput, TextInput } from './fields.tsx';
import { useFieldMessages } from './forms.js';
import type { SetupProps } from './kinds.tsx';
import { problemKey } from './problem-key.js';
import { connectionsKey } from './queries.js';
import { actionsSx, contentSx, dialogPaper, ShopConfirm, useAddShop } from './shop-confirm.tsx';

/**
 * "Connect Salla" (M24-06, the Salla notes of `Admin/Connection-Setup`): the
 * address to copy into the merchant's private app with the app's three
 * secrets, then a wait while the app is installed, as Salla sends its keys
 * itself, then the store's name to confirm. Closing the dialog keeps the
 * connection waiting; "Set up" opens it again where it was.
 */

const GUIDE =
  'https://github.com/Docker-Hunterpedia/Helpdock/blob/main/docs/guides/connections.md#salla';
const POLL_MS = 3000;

const FIELDS = ['clientId', 'clientSecret', 'webhookSecret'] as const;
type Name = (typeof FIELDS)[number];

const empty: Record<Name, string> = { clientId: '', clientSecret: '', webhookSecret: '' };

const stateKey = (brandId: string, connectionId: string) =>
  [...connectionsKey(brandId), connectionId, 'salla'] as const;

export function SallaSetup({ connection, onClose }: SetupProps): ReactNode {
  const [added, setAdded] = useState<Connection | null>(connection);
  const t = useT();
  const titleId = useId();

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth slotProps={dialogPaper}>
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.salla.title')}
      </DialogTitle>
      {added === null ? (
        <Keys onClose={onClose} onAdded={setAdded} />
      ) : (
        <Waiting connection={added} onClose={onClose} onRejected={() => setAdded(null)} />
      )}
    </Dialog>
  );
}

function Trail({ current }: { readonly current: number }): ReactNode {
  const t = useT();
  return (
    <StepTrail
      label={t('connections:settings.salla.steps.label')}
      doneLabel={t('connections:settings.salla.steps.done')}
      current={current}
      steps={[
        t('connections:settings.salla.steps.keys'),
        t('connections:settings.salla.steps.install'),
        t('connections:settings.salla.steps.confirm'),
      ]}
    />
  );
}

function Address({ url }: { readonly url: string }): ReactNode {
  const t = useT();
  return (
    <SecretInput
      label={t('connections:settings.salla.address')}
      hint={t('connections:settings.salla.addressHint')}
      secret={url}
    />
  );
}

/** Step 1: the address the app sends to, and the app's secrets. */
function Keys({
  onClose,
  onAdded,
}: {
  onClose(): void;
  onAdded(connection: Connection): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const address = useQuery<SallaAddress>({
    queryKey: [...connectionsKey(brand.id), 'salla-address'],
    queryFn: () => api.sallaAddress(brand.id),
    // One address for as long as this dialog is open, and a new one next time.
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const messages = useFieldMessages();
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<Partial<Record<Name, string>>>({});
  const [refused, setRefused] = useState<string | null>(null);

  // Nothing is asked of Salla yet: its keys arrive when the app is installed.
  const add = useAddShop({
    checkNow: false,
    onAdded,
    onProblem: (problem: ConnectionErrorCode) => setRefused(t(problemKey('salla', problem))),
    onError: (error) => setRefused(messages.refusal(error).message),
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const next: Partial<Record<Name, string>> = Object.fromEntries(
      FIELDS.filter((name) => !sallaCredentialSchema.safeParse(values[name]).success).map(
        (name) => [name, t('connections:settings.salla.valueInvalid')],
      ),
    );
    setErrors(next);
    setRefused(null);
    if (address.data !== undefined && Object.keys(next).length === 0) {
      add.mutate({ kind: 'salla', id: address.data.connectionId, ...values });
    }
  };

  return (
    <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
      <DialogContent sx={contentSx}>
        <Trail current={0} />
        {refused === null ? null : <AlertBanner tone="danger">{refused}</AlertBanner>}
        {address.error === null ? null : (
          <AlertBanner tone="danger">{messages.refusal(address.error).message}</AlertBanner>
        )}
        <AlertBanner tone="info">{t('connections:settings.notTested')}</AlertBanner>
        {address.data === undefined ? (
          address.isFetching ? (
            <LoadingSkeleton rows={2} />
          ) : null
        ) : (
          <Address url={address.data.webhookUrl} />
        )}
        {FIELDS.map((name) => (
          <TextInput
            key={name}
            label={t(`connections:settings.salla.${name}`)}
            value={values[name]}
            onChange={(value) => setValues((current) => ({ ...current, [name]: value }))}
            maxLength={500}
            dir="ltr"
            mono
            masked={name !== 'clientId'}
            error={errors[name]}
          />
        ))}
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('connections:settings.salla.hint')}
        </Typography>
        <Link href={GUIDE} target="_blank" rel="noreferrer" variant="body2">
          {t('connections:settings.salla.guide')}
        </Link>
      </DialogContent>
      <DialogActions sx={actionsSx}>
        <Button variant="text" color="secondary" onClick={onClose} disabled={add.isPending}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" variant="contained" disabled={add.isPending || !address.data}>
          {t('connections:settings.salla.continue')}
        </Button>
      </DialogActions>
    </Box>
  );
}

/** Step 2, until Salla's keys have arrived; then step 3. */
function Waiting({
  connection,
  onClose,
  onRejected,
}: {
  readonly connection: Connection;
  onClose(): void;
  onRejected(): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const salla = useQuery({
    queryKey: stateKey(brand.id, connection.id),
    queryFn: () => api.sallaState(brand.id, connection.id),
    gcTime: 0,
    refetchInterval: (query) => (query.state.data?.state === 'received' ? false : POLL_MS),
    // The merchant is in Salla's tab while this one waits.
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
  });
  const received = salla.data?.state === 'received';

  // Always in the same place, so a screen reader is already listening to it
  // when the step under it changes.
  const announcement = (
    <Box role="status" sx={visuallyHidden}>
      {salla.data === undefined ? '' : t(`connections:settings.salla.live.${salla.data.state}`)}
    </Box>
  );

  if (received) {
    return (
      <>
        {announcement}
        <ShopConfirm
          connection={connection}
          trail={<Trail current={2} />}
          onClose={onClose}
          onRejected={onRejected}
        />
      </>
    );
  }

  return (
    <>
      {announcement}
      <DialogContent sx={contentSx}>
        <Trail current={1} />
        {salla.isError ? (
          <AlertBanner tone="danger">{t('connections:settings.failed')}</AlertBanner>
        ) : null}
        {salla.data === undefined ? (
          salla.isError ? null : (
            <LoadingSkeleton rows={2} />
          )
        ) : (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <CircularProgress size={16} aria-hidden="true" />
              <Typography variant="body2">{t('connections:settings.salla.waiting')}</Typography>
            </Box>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('connections:settings.salla.waitingHint')}
            </Typography>
            <Address url={salla.data.webhookUrl} />
          </>
        )}
      </DialogContent>
      <DialogActions sx={actionsSx}>
        <Button variant="text" color="secondary" onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
      </DialogActions>
    </>
  );
}
