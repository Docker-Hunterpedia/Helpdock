import {
  CONNECTION_NAME_MAX,
  type Connection,
  type ConnectionApprovalLink,
  type ConnectionShop,
  wooCommerceKeySchema,
  wooCommerceSecretSchema,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { isConnectionsError } from '../../../connections/api.js';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { LoadingSkeleton } from '../../../ui/loading-skeleton.tsx';
import { StepTrail } from '../../../ui/step-trail.tsx';
import { useToast } from '../../../ui/toasts.tsx';
import { visuallyHidden } from '../../../ui/visually-hidden.js';
import { SwitchRow, TextInput } from './fields.tsx';
import { useFieldMessages } from './forms.js';
import type { SetupProps } from './kinds.tsx';
import { problemKey } from './problem-key.js';
import { connectionsKey } from './queries.js';

/**
 * "Connect WooCommerce" (M24-03, `Admin/Connection-Setup`): the shop's address,
 * the owner's approval on their own site (or a pasted read-only key), then the
 * shop's own name to confirm. Nothing is looked up until Connect. Closing the
 * dialog at any step keeps the connection waiting; "Set up" opens it again
 * where it was.
 */

const GUIDE =
  'https://github.com/Docker-Hunterpedia/Helpdock/blob/main/docs/guides/connections.md#woocommerce';
const POLL_MS = 3000;
const dialogPaper = { paper: { sx: { maxWidth: 480, borderRadius: '10px' } } };
const actionsSx = { padding: 4, gap: 2 };

/** Kept under the connections key, so a change to the list reads them again. */
const approvalKey = (brandId: string, connectionId: string) =>
  [...connectionsKey(brandId), connectionId, 'approval'] as const;
const shopKey = (brandId: string, connectionId: string) =>
  [...connectionsKey(brandId), connectionId, 'shop'] as const;

/**
 * A tab opened by the click itself, so it is not blocked as a pop-up, and sent
 * to the shop once its address is known. It gets no handle back to this one.
 */
const openTab = (): Window | null => {
  const tab = window.open('', '_blank');
  if (tab !== null) {
    tab.opener = null;
  }
  return tab;
};

const sendTo = (tab: Window | null, url: string): void => {
  if (tab !== null) {
    tab.location.href = url;
  }
};

const shopHost = (baseUrl: string): string => {
  const url = URL.parse(baseUrl);
  return url === null ? baseUrl : `${url.host}${url.pathname.replace(/\/+$/, '')}`;
};

export function WooCommerceSetup({ connection, denied = false, onClose }: SetupProps): ReactNode {
  const [added, setAdded] = useState<{
    connection: Connection;
    approval: ConnectionApprovalLink | undefined;
  } | null>(null);
  /** The address of a shop the admin said is not theirs, to type it again from. */
  const [rejected, setRejected] = useState<string | null>(null);
  const t = useT();
  const titleId = useId();
  const target = rejected === null ? (added?.connection ?? connection) : null;

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth slotProps={dialogPaper}>
      <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('connections:settings.woocommerce.title')}
      </DialogTitle>
      {target === null ? (
        <Address
          initialAddress={rejected ?? ''}
          onClose={onClose}
          onAdded={(next, approval) => {
            setRejected(null);
            setAdded({ connection: next, approval });
          }}
        />
      ) : (
        <Waiting
          key={target.id}
          connection={target}
          link={added?.approval}
          denied={denied}
          onClose={onClose}
          onRejected={() => {
            setAdded(null);
            setRejected(target.baseUrl);
          }}
        />
      )}
    </Dialog>
  );
}

function Trail({ current }: { readonly current: number }): ReactNode {
  const t = useT();
  return (
    <StepTrail
      label={t('connections:settings.woocommerce.steps.label')}
      doneLabel={t('connections:settings.woocommerce.steps.done')}
      current={current}
      steps={[
        t('connections:settings.woocommerce.steps.address'),
        t('connections:settings.woocommerce.steps.approve'),
        t('connections:settings.woocommerce.steps.confirm'),
      ]}
    />
  );
}

const contentSx = { display: 'flex', flexDirection: 'column', gap: 4 } as const;

/** Step 1: the address, and either the approval or a pasted key. */
function Address({
  initialAddress,
  onClose,
  onAdded,
}: {
  readonly initialAddress: string;
  onClose(): void;
  onAdded(connection: Connection, approval: ConnectionApprovalLink | undefined): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const messages = useFieldMessages();
  const [paste, setPaste] = useState(false);
  const [address, setAddress] = useState(initialAddress);
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<{ address?: string; key?: string; secret?: string }>({});
  const [refused, setRefused] = useState<string | null>(null);

  const add = useMutation({
    // The request may hold a pasted secret, the answer an approval address.
    gcTime: 0,
    mutationFn: async ({ tab }: { readonly tab: Window | null }) => {
      const { approval, ...added } = await api.createConnection(brand.id, {
        kind: 'woocommerce',
        baseUrl: address.trim(),
        ...(paste ? { consumerKey: key.trim(), consumerSecret: secret.trim() } : {}),
      });
      if (approval !== undefined) {
        sendTo(tab, approval.url);
        return { added, approval, problem: null };
      }
      // A pasted key is tried at once, and not kept when the shop refuses it.
      let shop: ConnectionShop;
      try {
        shop = await api.connectionShop(brand.id, added.id);
        if (shop.outcome === 'error') {
          await api.removeConnection(brand.id, added.id);
        }
      } catch (error) {
        try {
          await api.removeConnection(brand.id, added.id);
        } catch {
          // It could not be removed: show it, with Try again and Not my shop,
          // rather than leave a key behind unseen and add another on a retry.
          return { added, approval, problem: null };
        }
        throw error;
      }
      if (shop.outcome === 'error') {
        return { added, approval, problem: shop.code };
      }
      queryClient.setQueryData(shopKey(brand.id, added.id), shop);
      return { added, approval, problem: null };
    },
    onSuccess: ({ added, approval, problem }) => {
      if (problem === null) {
        onAdded(added, approval);
      } else {
        setErrors({ secret: t(problemKey('woocommerce', problem)) });
      }
    },
    // After a failure too: a connection may have been added before it.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id), exact: true }),
    onError: (error, { tab }) => {
      tab?.close();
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
    const next = {
      address: messages.address(address),
      key:
        paste && !wooCommerceKeySchema.safeParse(key).success
          ? t('connections:settings.woocommerce.paste.keyInvalid')
          : undefined,
      secret:
        paste && !wooCommerceSecretSchema.safeParse(secret).success
          ? t('connections:settings.woocommerce.paste.secretInvalid')
          : undefined,
    };
    const found = Object.fromEntries(Object.entries(next).filter(([, value]) => value));
    setErrors(found);
    setRefused(null);
    if (Object.keys(found).length === 0) {
      add.mutate({ tab: paste ? null : openTab() });
    }
  };

  return (
    <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
      <DialogContent sx={contentSx}>
        <Trail current={0} />
        {refused === null ? null : <AlertBanner tone="danger">{refused}</AlertBanner>}
        <TextInput
          label={t('connections:settings.woocommerce.address')}
          value={address}
          onChange={setAddress}
          maxLength={2000}
          dir="ltr"
          inputMode="url"
          hint={t('connections:settings.woocommerce.addressHint')}
          error={errors.address}
        />
        {paste ? (
          <>
            <TextInput
              label={t('connections:settings.woocommerce.paste.key')}
              value={key}
              onChange={setKey}
              dir="ltr"
              mono
              error={errors.key}
            />
            <TextInput
              label={t('connections:settings.woocommerce.paste.secret')}
              value={secret}
              onChange={setSecret}
              dir="ltr"
              mono
              masked
              error={errors.secret}
            />
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('connections:settings.woocommerce.paste.how')}
            </Typography>
            <Link href={GUIDE} target="_blank" rel="noreferrer" variant="body2">
              {t('connections:settings.woocommerce.paste.guide')}
            </Link>
          </>
        ) : (
          <AlertBanner tone="info">{t('connections:settings.woocommerce.next')}</AlertBanner>
        )}
        <Button
          variant="text"
          color="secondary"
          onClick={() => {
            setPaste((now) => !now);
            setErrors({});
            setRefused(null);
          }}
          sx={{ alignSelf: 'flex-start' }}
        >
          {t(
            paste
              ? 'connections:settings.woocommerce.approveInstead'
              : 'connections:settings.woocommerce.pasteInstead',
          )}
        </Button>
      </DialogContent>
      <DialogActions sx={actionsSx}>
        <Button variant="text" color="secondary" onClick={onClose} disabled={add.isPending}>
          {t('common:actions.cancel')}
        </Button>
        <Button
          type="submit"
          variant="contained"
          disabled={add.isPending}
          startIcon={paste ? undefined : <ExternalLink size={16} aria-hidden="true" />}
        >
          {t(
            paste
              ? 'connections:settings.woocommerce.paste.check'
              : 'connections:settings.woocommerce.continue',
          )}
        </Button>
      </DialogActions>
    </Box>
  );
}

/** A connection that exists: what its approval is doing decides the step. */
function Waiting({
  connection,
  link,
  denied,
  onClose,
  onRejected,
}: {
  readonly connection: Connection;
  /** Only while the dialog that asked for it is open. */
  readonly link: ConnectionApprovalLink | undefined;
  readonly denied: boolean;
  onClose(): void;
  onRejected(): void;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState(link);

  const approval = useQuery({
    queryKey: approvalKey(brand.id, connection.id),
    queryFn: () => api.connectionApproval(brand.id, connection.id),
    gcTime: 0,
    refetchInterval: (query) => (query.state.data?.state === 'waiting' ? POLL_MS : false),
    // The owner is on the shop's tab while this one waits.
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
  });

  const again = useMutation({
    gcTime: 0,
    mutationFn: async ({ tab }: { readonly tab: Window | null }) => {
      const next = await api.approveConnection(brand.id, connection.id);
      sendTo(tab, next.url);
      return next;
    },
    onSuccess: async (next) => {
      setCurrent(next);
      await queryClient.invalidateQueries({ queryKey: approvalKey(brand.id, connection.id) });
    },
    onError: (_error, { tab }) => tab?.close(),
  });

  const openAgain = (): void => {
    if (current !== undefined && Date.parse(current.expiresAt) > Date.now()) {
      sendTo(openTab(), current.url);
    } else {
      again.mutate({ tab: openTab() });
    }
  };

  // Read, never fetched, here: the confirmation step fetches it.
  const shop = useQuery({
    queryKey: shopKey(brand.id, connection.id),
    queryFn: () => api.connectionShop(brand.id, connection.id),
    gcTime: 0,
    enabled: false,
  });

  const failed = approval.isError || again.isError;
  const unread = approval.isError && approval.data === undefined;
  const expired = approval.data?.state === 'expired';
  const received = approval.data?.state === 'received';
  const announced =
    received && shop.data?.outcome === 'ok' ? 'shown' : (approval.data?.state ?? null);

  // Always in the same place, so a screen reader is already listening to it
  // when the step under it changes.
  const announcement = (
    <Box role="status" sx={visuallyHidden}>
      {announced === null ? '' : t(`connections:settings.woocommerce.live.${announced}`)}
    </Box>
  );

  if (received) {
    return (
      <>
        {announcement}
        <Confirm connection={connection} onClose={onClose} onRejected={onRejected} />
      </>
    );
  }

  return (
    <>
      {announcement}
      <DialogContent sx={contentSx}>
        <Trail current={1} />
        {failed ? (
          <AlertBanner tone="danger">{t('connections:settings.failed')}</AlertBanner>
        ) : null}
        {approval.isPending ? <LoadingSkeleton rows={2} /> : null}
        {expired ? (
          <AlertBanner tone="warning">{t('connections:settings.woocommerce.expired')}</AlertBanner>
        ) : null}
        {approval.data?.state === 'waiting' ? (
          <>
            {denied ? (
              <AlertBanner tone="info">{t('connections:settings.woocommerce.denied')}</AlertBanner>
            ) : null}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <CircularProgress size={16} aria-hidden="true" />
              <Typography variant="body2">
                {t('connections:settings.woocommerce.waiting')}{' '}
                <bdi>{shopHost(connection.baseUrl)}</bdi>
              </Typography>
            </Box>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {t('connections:settings.woocommerce.valid')}
            </Typography>
          </>
        ) : null}
      </DialogContent>
      <DialogActions sx={actionsSx}>
        {expired ? (
          <Button
            variant="contained"
            disabled={again.isPending}
            onClick={() => again.mutate({ tab: openTab() })}
          >
            {t('connections:settings.woocommerce.startAgain')}
          </Button>
        ) : (
          <>
            <Button variant="text" color="secondary" onClick={onClose}>
              {t('common:actions.cancel')}
            </Button>
            {unread ? (
              <Button
                variant="outlined"
                color="secondary"
                disabled={approval.isFetching}
                onClick={() => void approval.refetch()}
              >
                {t('connections:card.tryAgain')}
              </Button>
            ) : (
              <Button
                variant="outlined"
                color="secondary"
                disabled={approval.data === undefined || again.isPending}
                startIcon={<ExternalLink size={16} aria-hidden="true" />}
                onClick={openAgain}
              >
                {t('connections:settings.woocommerce.openAgain')}
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </>
  );
}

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

/** Step 3: the shop's own name, the connection's name and who reads it. */
function Confirm({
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
      {t('connections:settings.woocommerce.notMine')}
    </Button>
  );

  const answer: ConnectionShop | undefined = shop.data;
  if (answer?.outcome !== 'ok') {
    return (
      <>
        <FocusedContent>
          <Trail current={2} />
          {shop.isFetching ? (
            <LoadingSkeleton rows={3} />
          ) : (
            <AlertBanner tone="danger">
              {answer === undefined
                ? t('connections:settings.failed')
                : t(problemKey('woocommerce', answer.code))}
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
  changed,
  notMine,
  onClose,
  onChanged,
}: {
  readonly connection: Connection;
  readonly shopName: string;
  readonly revision: number;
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
  const [nameError, setNameError] = useState<string | undefined>(undefined);

  const connect = useMutation({
    mutationFn: () =>
      api.updateConnection(brand.id, connection.id, {
        confirm: true,
        revision,
        name: name.trim(),
        showToAgents,
        useInAutoReply,
      }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id), exact: true });
      toast({
        tone: 'success',
        message: t('connections:settings.toast.connected', { name: saved.name }),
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
        <Trail current={2} />
        {changed ? (
          <AlertBanner tone="warning">{t('connections:settings.woocommerce.changed')}</AlertBanner>
        ) : null}
        <AlertBanner tone="success">
          <Box component="span" sx={{ display: 'block', fontWeight: 600 }}>
            <bdi>{shopName}</bdi> · <bdi>{host}</bdi>
          </Box>
          {t('connections:settings.woocommerce.isYours')}
        </AlertBanner>
        <TextInput
          label={t('connections:settings.setup.name')}
          value={name}
          onChange={setName}
          maxLength={CONNECTION_NAME_MAX}
          error={nameError}
        />
        <SwitchRow
          label={t('connections:settings.woocommerce.showOrders')}
          hint={t('connections:settings.woocommerce.showOrdersHint')}
          checked={showToAgents}
          onChange={setShowToAgents}
        />
        <SwitchRow
          label={t('connections:settings.woocommerce.useOrders')}
          hint={t('connections:settings.woocommerce.useOrdersHint')}
          checked={useInAutoReply}
          onChange={setUseInAutoReply}
        />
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
