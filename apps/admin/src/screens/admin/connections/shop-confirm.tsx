import {
  CONNECTION_NAME_MAX,
  type Connection,
  type ConnectionCreateRequest,
  type ConnectionErrorCode,
  type ConnectionShop,
  withoutTrailingSlashes,
} from '@helpdock/schemas';
import { Box, Button, DialogActions, DialogContent } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { isConnectionsError } from '../../../connections/api.js';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { LoadingSkeleton } from '../../../ui/loading-skeleton.tsx';
import { useToast } from '../../../ui/toasts.tsx';
import { isolate } from '../../tickets/format.js';
import { SwitchRow, TextInput } from './fields.tsx';
import { useFieldMessages } from './forms.js';
import { problemKey } from './problem-key.js';
import { connectionsKey } from './queries.js';

/**
 * The last step of connecting a shop (`Admin/Connection-Setup`): the shop's own
 * name, read with the key, which the admin confirms before anything is looked up.
 */

export const dialogPaper = { paper: { sx: { maxWidth: 480, borderRadius: '10px' } } };
export const actionsSx = { padding: 4, gap: 2 };
export const contentSx = { display: 'flex', flexDirection: 'column', gap: 4 } as const;

/** Kept under the connections key, so a change to the list reads them again. */
export const shopKey = (brandId: string, connectionId: string) =>
  [...connectionsKey(brandId), connectionId, 'shop'] as const;

const shopHost = (baseUrl: string): string => {
  const url = URL.parse(baseUrl);
  return url === null ? baseUrl : `${url.host}${withoutTrailingSlashes(url.pathname)}`;
};

/** The confirmation's content, which takes the focus the waiting step held. */
function FocusedContent({ children }: { readonly children: ReactNode }): ReactNode {
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => content.current?.focus(), []);
  return (
    <DialogContent ref={content} tabIndex={-1} sx={{ ...contentSx, outline: 'none' }}>
      {children}
    </DialogContent>
  );
}

/**
 * Adds a shop whose keys were typed, and tries them at once: a key the shop
 * refuses is not kept.
 */
export function useAddShop({
  checkNow = true,
  onAdded,
  onProblem,
  onError,
}: {
  /** `false` for a shop whose keys arrive later, by themselves. */
  readonly checkNow?: boolean;
  onAdded(connection: Connection): void;
  onProblem(code: ConnectionErrorCode): void;
  onError(error: unknown): void;
}) {
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();

  return useMutation({
    // The request holds the app's secrets.
    gcTime: 0,
    mutationFn: async (request: ConnectionCreateRequest) => {
      const created = await api.createConnection(brand.id, request);
      if (!checkNow) {
        return { created, problem: null };
      }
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
    onSuccess: ({ created, problem }) => (problem === null ? onAdded(created) : onProblem(problem)),
    // After a failure too: a connection may have been added before it.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id), exact: true }),
    onError,
  });
}

/** The shop's own name, the connection's name and who reads it. */
export function ShopConfirm({
  connection,
  trail,
  onClose,
  onRejected,
}: {
  readonly connection: Connection;
  /** Where in its steps a shop's dialog is, if it has steps. */
  readonly trail?: ReactNode;
  onClose(): void;
  onRejected(): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const toast = useToast();
  const [changed, setChanged] = useState(false);

  const shop = useQuery({
    queryKey: shopKey(brand.id, connection.id),
    queryFn: () => api.connectionShop(brand.id, connection.id),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });

  const reject = useMutation({
    mutationFn: () => api.removeConnection(brand.id, connection.id),
    onSuccess: async () => {
      onRejected();
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id), exact: true });
    },
    onError: () => toast({ tone: 'danger', message: t('connections:settings.failed') }),
  });

  const notMine = (
    <Button
      variant="text"
      color="secondary"
      disabled={reject.isPending}
      onClick={() => reject.mutate()}
    >
      {t('connections:settings.shop.notMine')}
    </Button>
  );

  const answer: ConnectionShop | undefined = shop.data;
  if (answer?.outcome !== 'ok') {
    return (
      <>
        <FocusedContent>
          {trail}
          {shop.isFetching ? (
            <LoadingSkeleton rows={3} />
          ) : (
            <AlertBanner tone="danger">
              {answer === undefined
                ? t('connections:settings.failed')
                : t(problemKey(connection.kind, answer.code))}
            </AlertBanner>
          )}
        </FocusedContent>
        <DialogActions sx={actionsSx}>
          {notMine}
          <Button
            variant="outlined"
            color="secondary"
            disabled={shop.isFetching}
            onClick={() => void shop.refetch()}
          >
            {t('connections:card.tryAgain')}
          </Button>
        </DialogActions>
      </>
    );
  }

  return (
    <ConfirmForm
      // A new key is a new shop to look at.
      key={answer.revision}
      connection={connection}
      shopName={answer.name}
      revision={answer.revision}
      recentOnlyDays={answer.recentOnlyDays}
      accessUnchecked={answer.accessUnchecked === true}
      trail={trail}
      changed={changed}
      notMine={notMine}
      onClose={onClose}
      onChanged={() => {
        setChanged(true);
        void shop.refetch();
      }}
    />
  );
}

function ConfirmForm({
  connection,
  shopName,
  revision,
  recentOnlyDays,
  accessUnchecked,
  trail,
  changed,
  notMine,
  onClose,
  onChanged,
}: {
  readonly connection: Connection;
  readonly shopName: string;
  readonly revision: number;
  /** Set when the key reaches only recent orders. */
  readonly recentOnlyDays: number | undefined;
  /** The vendor did not say what the key may do. */
  readonly accessUnchecked: boolean;
  readonly trail: ReactNode;
  /** The key changed since this was last shown. */
  readonly changed: boolean;
  readonly notMine: ReactNode;
  onClose(): void;
  onChanged(): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const toast = useToast();
  const messages = useFieldMessages();
  const host = shopHost(connection.baseUrl);
  const [name, setName] = useState(
    connection.name === new URL(connection.baseUrl).host
      ? shopName.slice(0, CONNECTION_NAME_MAX)
      : connection.name,
  );
  const [showToAgents, setShowToAgents] = useState(connection.showToAgents);
  const [useInAutoReply, setUseInAutoReply] = useState(connection.useInAutoReply);
  const [signedIn, setSignedIn] = useState(connection.externalIdIsCustomerId);
  const [nameError, setNameError] = useState<string | undefined>(undefined);

  const connect = useMutation({
    mutationFn: () =>
      api.updateConnection(brand.id, connection.id, {
        confirm: true,
        revision,
        name: name.trim(),
        showToAgents,
        useInAutoReply,
        ...(connection.kind === 'woocommerce' ? { externalIdIsCustomerId: signedIn } : {}),
      }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id), exact: true });
      toast({
        tone: 'success',
        message: t('connections:settings.toast.connected', { name: isolate(saved.name) }),
      });
      onClose();
    },
    onError: (error) => {
      if (isConnectionsError(error) && error.reason === 'connection-changed') {
        onChanged();
      } else {
        toast({ tone: 'danger', message: t('connections:settings.failed') });
      }
    },
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const problem = messages.name(name);
    setNameError(problem);
    if (problem === undefined) {
      connect.mutate();
    }
  };

  return (
    <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
      <FocusedContent>
        {trail}
        {changed ? (
          <AlertBanner tone="warning">{t('connections:settings.shop.changed')}</AlertBanner>
        ) : null}
        <AlertBanner tone="success">
          <Box component="span" sx={{ display: 'block', fontWeight: 600 }}>
            <bdi>{shopName}</bdi>
            {/* Zid and Salla stores have no address of their own here: all are read
                from the vendor's. */}
            {connection.kind === 'zid' || connection.kind === 'salla' ? null : (
              <>
                {' '}
                · <bdi>{host}</bdi>
              </>
            )}
          </Box>
          {/* Zid is read for orders only, so customers are not mentioned. */}
          {t(
            accessUnchecked
              ? 'connections:settings.shop.isYoursShort'
              : connection.kind === 'zid'
                ? 'connections:settings.zid.isYours'
                : 'connections:settings.shop.isYours',
          )}
        </AlertBanner>
        {accessUnchecked ? (
          <AlertBanner tone="warning">{t('connections:settings.shop.unchecked')}</AlertBanner>
        ) : null}
        {recentOnlyDays === undefined ? null : (
          <AlertBanner tone="warning">
            {t('connections:settings.shop.recentOnly', { days: recentOnlyDays })}
          </AlertBanner>
        )}
        <TextInput
          label={t('connections:settings.setup.name')}
          value={name}
          onChange={setName}
          maxLength={CONNECTION_NAME_MAX}
          error={nameError}
        />
        <SwitchRow
          label={t('connections:settings.shop.showOrders')}
          hint={t('connections:settings.shop.showOrdersHint')}
          checked={showToAgents}
          onChange={setShowToAgents}
        />
        <SwitchRow
          label={t('connections:settings.shop.useOrders')}
          hint={t('connections:settings.shop.useOrdersHint')}
          checked={useInAutoReply}
          onChange={setUseInAutoReply}
        />
        {connection.kind === 'woocommerce' ? (
          <SwitchRow
            label={t('connections:settings.woocommerce.signedIn')}
            hint={t('connections:settings.woocommerce.signedInHint')}
            checked={signedIn}
            onChange={setSignedIn}
          />
        ) : null}
      </FocusedContent>
      <DialogActions sx={actionsSx}>
        {notMine}
        <Button type="submit" variant="contained" disabled={connect.isPending}>
          {t('connections:settings.setup.connect')}
        </Button>
      </DialogActions>
    </Box>
  );
}
