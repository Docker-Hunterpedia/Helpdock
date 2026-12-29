import { CONNECTION_NAME_MAX, type Connection } from '@helpdock/schemas';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { useToast } from '../../../ui/toasts.tsx';
import { isolate } from '../../tickets/format.js';
import { SecretInput, SwitchRow, TextInput } from './fields.tsx';
import { type AddressErrors, useFieldMessages } from './forms.js';
import type { SetupProps } from './kinds.tsx';
import { connectionsKey } from './queries.js';
import { TryIt } from './try-it.tsx';

/**
 * "Connect your own system" (`Admin/Connection-Setup`): the name and address
 * first, since the api issues the signing secret when the connection is made,
 * then the secret once, a test, and Connect. Leaving after the first step keeps
 * the connection waiting; nothing is looked up until it is connected.
 */

const dialogPaper = { paper: { sx: { maxWidth: 480, borderRadius: '10px' } } };

export function OwnSystemSetup({ connection, onClose }: SetupProps): ReactNode {
  const [created, setCreated] = useState<{ connection: Connection; secret: string } | null>(null);
  const target = created?.connection ?? connection;

  return target === null ? (
    <Details
      onClose={onClose}
      onCreated={(next, secret) => setCreated({ connection: next, secret })}
    />
  ) : (
    <Try connection={target} secret={created?.secret} onClose={onClose} />
  );
}

function Details({
  onClose,
  onCreated,
}: {
  onClose(): void;
  onCreated(connection: Connection, secret: string): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const messages = useFieldMessages();
  const titleId = useId();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [showToAgents, setShowToAgents] = useState(true);
  const [useInAutoReply, setUseInAutoReply] = useState(false);
  const [errors, setErrors] = useState<AddressErrors>({});
  const [refused, setRefused] = useState<string | null>(null);

  const create = useMutation({
    // The answer holds the signing secret: keep it no longer than the dialog.
    gcTime: 0,
    mutationFn: () =>
      api.createConnection(brand.id, {
        kind: 'custom',
        name: name.trim(),
        baseUrl: address.trim(),
        showToAgents,
        useInAutoReply,
      }),
    onSuccess: async ({ signingSecret, ...connection }) => {
      // An own system's answer always carries its secret.
      onCreated(connection, signingSecret ?? '');
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id) });
    },
    onError: (error) => {
      const { onAddress, message } = messages.refusal(error);
      if (onAddress) {
        setErrors({ address: message });
      } else {
        setRefused(message);
      }
    },
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const next = { name: messages.name(name), address: messages.address(address) };
    setErrors(next);
    setRefused(null);
    if (next.name === undefined && next.address === undefined) {
      create.mutate();
    }
  };

  return (
    <Dialog
      open
      onClose={() => {
        if (!create.isPending) {
          onClose();
        }
      }}
      aria-labelledby={titleId}
      fullWidth
      slotProps={dialogPaper}
    >
      <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
        <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
          {t('connections:settings.setup.title')}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {refused === null ? null : <AlertBanner tone="danger">{refused}</AlertBanner>}
          <TextInput
            label={t('connections:settings.setup.name')}
            value={name}
            onChange={setName}
            maxLength={CONNECTION_NAME_MAX}
            error={errors.name}
          />
          <TextInput
            label={t('connections:settings.setup.address')}
            value={address}
            onChange={setAddress}
            maxLength={2000}
            dir="ltr"
            inputMode="url"
            hint={t('connections:settings.setup.addressHint')}
            error={errors.address}
          />
          <SwitchRow
            label={t('connections:settings.setup.showToAgents')}
            hint={t('connections:settings.setup.showToAgentsNewHint')}
            checked={showToAgents}
            onChange={setShowToAgents}
          />
          <SwitchRow
            label={t('connections:settings.setup.useInAssistant')}
            hint={t('connections:settings.setup.useInAssistantHint')}
            checked={useInAutoReply}
            onChange={setUseInAutoReply}
          />
        </DialogContent>
        <DialogActions sx={{ padding: 4, gap: 2 }}>
          <Button variant="text" onClick={onClose} disabled={create.isPending}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            {t('connections:settings.setup.create')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function Try({
  connection,
  secret,
  onClose,
}: {
  readonly connection: Connection;
  /** Only for the connection just added: it is never readable again. */
  readonly secret: string | undefined;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const toast = useToast();
  const titleId = useId();
  const testId = useId();
  const [testing, setTesting] = useState(false);
  // The address is fixed for the life of this dialog, so this is a test of it.
  const [tested, setTested] = useState(false);
  const whyId = useId();
  const mayConnect = tested && !testing;

  const connect = useMutation({
    mutationFn: () => api.updateConnection(brand.id, connection.id, { confirm: true }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id) });
      toast({
        tone: 'success',
        message: t('connections:settings.toast.connected', { name: isolate(connection.name) }),
      });
      onClose();
    },
    onError: () => toast({ tone: 'danger', message: t('connections:settings.failed') }),
  });

  return (
    // No `onClose`: Esc or a stray click must not throw away a secret shown only here.
    <Dialog open aria-labelledby={titleId} fullWidth slotProps={dialogPaper}>
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.setup.title')}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <TextInput
          label={t('connections:settings.setup.address')}
          value={connection.baseUrl}
          readOnly
          dir="ltr"
          hint={t('connections:settings.setup.addressHint')}
        />
        {secret === undefined ? (
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
            {t('connections:settings.setup.secretGone')}
          </Typography>
        ) : (
          <SecretInput
            label={t('connections:settings.setup.secret')}
            hint={t('connections:settings.setup.secretHint')}
            secret={secret}
          />
        )}
        <Box
          sx={{
            borderBlockStart: `1px solid ${tokens['border.default']}`,
            paddingBlockStart: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
          }}
        >
          <Typography variant="bodyStrong" component="h3">
            {t('connections:settings.setup.tryIt')}
          </Typography>
          <TryIt
            connection={connection}
            formId={testId}
            onBusyChange={setTesting}
            onTested={setTested}
          />
          {mayConnect ? null : (
            <Typography id={whyId} variant="caption" sx={{ color: 'text.secondary' }}>
              {t('connections:settings.setup.testFirst')}
            </Typography>
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={{ padding: 4, gap: 2 }}>
        <Button variant="text" onClick={onClose} disabled={connect.isPending}>
          {t('connections:settings.setup.finishLater')}
        </Button>
        <Button type="submit" form={testId} variant="outlined" color="inherit" disabled={testing}>
          {t('connections:settings.test.run')}
        </Button>
        <Button
          variant="contained"
          disabled={!mayConnect || connect.isPending}
          aria-describedby={mayConnect ? undefined : whyId}
          onClick={() => connect.mutate()}
        >
          {t('connections:settings.setup.connect')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
