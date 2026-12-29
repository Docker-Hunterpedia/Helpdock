import {
  type Connection,
  type ConnectionErrorCode,
  shopifyCredentialSchema,
  shopifyHost,
} from '@helpdock/schemas';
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { TextInput } from './fields.tsx';
import { useFieldMessages } from './forms.js';
import type { SetupProps } from './kinds.tsx';
import { problemKey } from './problem-key.js';
import { connectionsKey } from './queries.js';
import { actionsSx, contentSx, dialogPaper, ShopConfirm, shopKey } from './shop-confirm.tsx';

/**
 * "Connect Shopify" (M24-04, `Admin/Connection-Setup`): the store's
 * `myshopify.com` address and the client id and secret of the merchant's own
 * app, checked by reading the shop, then the shop's name to confirm. A key the
 * shop refuses is not kept.
 */

const GUIDE =
  'https://github.com/Docker-Hunterpedia/Helpdock/blob/main/docs/guides/connections.md#shopify';

/** Failures that are about the app's credentials; the rest are about the store. */
const ABOUT_THE_APP: ReadonlySet<ConnectionErrorCode> = new Set([
  'auth_failed',
  'key_can_write',
  'missing_access',
]);

interface Errors {
  address?: string;
  clientId?: string;
  secret?: string;
}

export function ShopifySetup({ connection, onClose }: SetupProps): ReactNode {
  const [added, setAdded] = useState<Connection | null>(connection);
  /** The address of a shop the admin said is not theirs, to type it again from. */
  const [rejected, setRejected] = useState('');
  const t = useT();
  const titleId = useId();

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth slotProps={dialogPaper}>
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.shopify.title')}
      </DialogTitle>
      {added === null ? (
        <AppForm initialAddress={rejected} onClose={onClose} onAdded={setAdded} />
      ) : (
        <ShopConfirm
          connection={added}
          onClose={onClose}
          onRejected={() => {
            setRejected(new URL(added.baseUrl).host);
            setAdded(null);
          }}
        />
      )}
    </Dialog>
  );
}

function AppForm({
  initialAddress,
  onClose,
  onAdded,
}: {
  readonly initialAddress: string;
  onClose(): void;
  onAdded(connection: Connection): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const messages = useFieldMessages();
  const [address, setAddress] = useState(initialAddress);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [refused, setRefused] = useState<string | null>(null);

  const add = useMutation({
    // The request holds the app's secret.
    gcTime: 0,
    mutationFn: async () => {
      const created = await api.createConnection(brand.id, {
        kind: 'shopify',
        baseUrl: address.trim(),
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
      });
      // Tried at once, and not kept when the shop refuses it.
      try {
        const shop = await api.connectionShop(brand.id, created.id);
        if (shop.outcome === 'ok') {
          queryClient.setQueryData(shopKey(brand.id, created.id), shop);
          return { created, problem: null };
        }
        await api.removeConnection(brand.id, created.id);
        return { created, problem: shop.code };
      } catch (error) {
        try {
          await api.removeConnection(brand.id, created.id);
        } catch {
          // It could not be removed: show it, with Try again and Not my shop,
          // rather than leave a secret behind unseen and add another on a retry.
          return { created, problem: null };
        }
        throw error;
      }
    },
    onSuccess: ({ created, problem }) => {
      if (problem === null) {
        onAdded(created);
      } else if (problem === 'rate_limited') {
        setRefused(t(problemKey('shopify', problem)));
      } else {
        const message = t(problemKey('shopify', problem));
        setErrors(ABOUT_THE_APP.has(problem) ? { secret: message } : { address: message });
      }
    },
    // After a failure too: a connection may have been added before it.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id), exact: true }),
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
    const next: Errors = {
      ...(shopifyHost(address) === null
        ? { address: t('connections:settings.shopify.addressInvalid') }
        : {}),
      ...(shopifyCredentialSchema.safeParse(clientId).success
        ? {}
        : { clientId: t('connections:settings.shopify.clientIdInvalid') }),
      ...(shopifyCredentialSchema.safeParse(clientSecret).success
        ? {}
        : { secret: t('connections:settings.shopify.secretInvalid') }),
    };
    setErrors(next);
    setRefused(null);
    if (Object.keys(next).length === 0) {
      add.mutate();
    }
  };

  return (
    <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
      <DialogContent sx={contentSx}>
        {refused === null ? null : <AlertBanner tone="danger">{refused}</AlertBanner>}
        <AlertBanner tone="info">{t('connections:settings.notTested')}</AlertBanner>
        <TextInput
          label={t('connections:settings.shopify.address')}
          value={address}
          onChange={setAddress}
          maxLength={200}
          dir="ltr"
          inputMode="url"
          error={errors.address}
        />
        <TextInput
          label={t('connections:settings.shopify.clientId')}
          value={clientId}
          onChange={setClientId}
          maxLength={200}
          dir="ltr"
          mono
          error={errors.clientId}
        />
        <TextInput
          label={t('connections:settings.shopify.clientSecret')}
          value={clientSecret}
          onChange={setClientSecret}
          maxLength={200}
          dir="ltr"
          mono
          masked
          error={errors.secret}
        />
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('connections:settings.shopify.hint')}
        </Typography>
        <Link href={GUIDE} target="_blank" rel="noreferrer" variant="body2">
          {t('connections:settings.shopify.guide')}
        </Link>
      </DialogContent>
      <DialogActions sx={actionsSx}>
        <Button variant="text" color="secondary" onClick={onClose} disabled={add.isPending}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" variant="contained" disabled={add.isPending}>
          {t('connections:settings.shopify.check')}
        </Button>
      </DialogActions>
    </Box>
  );
}
