import type {
  ConnectionErrorCode,
  ConnectionRecords,
  CustomerRecords,
  LookedUpRecord,
} from '@helpdock/schemas';
import { monoFontStyle } from '@helpdock/ui';
import {
  Box,
  Button,
  IconButton,
  Link as MuiLink,
  Skeleton,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleAlert, Package, RotateCcw, Search, TriangleAlert } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { useSemanticTokens } from '../../app/tokens.js';
import { isAuthError } from '../../auth/api.js';
import { isConnectionsError } from '../../connections/api.js';
import { useConnectionsApi } from '../../connections/context.tsx';
import { formatDay, formatDayMonth } from '../../ui/format.js';
import { visuallyHidden } from '../../ui/visually-hidden.js';
import { Pill } from '../tickets/badges.tsx';
import {
  type CardTitle,
  cardTitle,
  namedIdentifier,
  newestFirst,
  RECORDS_SHOWN,
  statusTone,
  unprovedIdentifier,
} from './records-view.js';

/**
 * DESIGN §6.3 CustomerRecordsCard (M24-08, `Admin/Ticket-CustomerRecords`): a
 * customer's records in the brand's connected systems, on a ticket and on a
 * contact.
 *
 * It reads on its own, so a slow system never holds the ticket back, and it
 * draws nothing when no connection applies. A failed look-up is always said as
 * one: it never reads as "no orders". Everything a system sends is somebody
 * else's text: rendered as text, wrapped, and isolated in its direction.
 */

/** The card appears while still loading only after this, so a brand with no system sees nothing. */
const SKELETON_AFTER_MS = 300;

export type RecordsSubject =
  | { readonly kind: 'ticket'; readonly id: string }
  | { readonly kind: 'contact'; readonly id: string };

export const recordsKey = (brandId: string, subject: RecordsSubject) =>
  ['customer-records', brandId, subject.kind, subject.id] as const;

export function CustomerRecordsCard({
  brandId,
  subject,
  canFindByNumber,
}: {
  readonly brandId: string;
  readonly subject: RecordsSubject;
  /** The write permission, which looking up by number needs. */
  readonly canFindByNumber: boolean;
}): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const read = (number?: string): Promise<CustomerRecords> =>
    subject.kind === 'ticket'
      ? api.ticketRecords(brandId, subject.id, number)
      : api.contactRecords(brandId, subject.id, number);

  const records = useQuery({
    queryKey: recordsKey(brandId, subject),
    queryFn: () => read(),
  });
  // A mutation: each look-up by number counts against a limit, so nothing may repeat one.
  const byNumber = useMutation({
    mutationFn: async (number: string) => ({ number, answer: await read(number) }),
  });
  const slow = useElapsed(records.isPending, SKELETON_AFTER_MS);

  const refresh = (): void => {
    byNumber.reset();
    void records.refetch();
  };

  if (records.isPending) {
    return slow ? (
      <Frame title={{ kind: 'orders' }} onRefresh={refresh}>
        <LoadingLines label={t('connections:card.loading')} />
      </Frame>
    ) : null;
  }

  if (records.data === undefined) {
    return (
      <Frame title={{ kind: 'records' }} onRefresh={refresh}>
        <Notice tone="danger">{t('connections:card.failed')}</Notice>
        <RetryButton onClick={refresh} />
      </Frame>
    );
  }

  if (records.data.results.length === 0) {
    return null;
  }

  const found = byNumber.data;
  const shown = found?.answer ?? records.data;
  const title = cardTitle(records.data.results);
  const unproved = unprovedIdentifier(shown.customer, shown.results);
  const allFailed = shown.results.every(
    (result) => result.status === 'error' && result.code !== 'no_identifier',
  );

  return (
    <Frame title={title} onRefresh={refresh}>
      {unproved === null ? null : (
        <Notice tone="warning">
          {t('connections:card.unverified', { value: isolate(unproved) })}
        </Notice>
      )}
      {shown.results.map((result) => (
        <SystemResult
          key={result.connectionId}
          result={result}
          title={title}
          identifier={namedIdentifier(shown.customer)}
          number={found?.number}
          onRetry={found === undefined ? refresh : () => byNumber.mutate(found.number)}
        />
      ))}
      {found === undefined ? null : (
        <Button size="small" variant="text" onClick={() => byNumber.reset()}>
          {t('connections:card.back')}
        </Button>
      )}
      {canFindByNumber && !allFailed ? (
        <FindByNumber
          orders={title.kind === 'orders'}
          busy={byNumber.isPending}
          error={byNumber.error}
          onFind={(number) => byNumber.mutate(number)}
          onChange={() => {
            if (byNumber.isError) {
              byNumber.reset();
            }
          }}
        />
      ) : null}
    </Frame>
  );
}

/** A direction isolate around somebody else's text inside a translated sentence. */
const isolate = (value: string): string => `\u2068${value}\u2069`;

function useElapsed(running: boolean, afterMs: number): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!running) {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), afterMs);
    return () => clearTimeout(timer);
  }, [running, afterMs]);

  return elapsed;
}

function Frame({
  title,
  onRefresh,
  children,
}: {
  readonly title: CardTitle;
  onRefresh(): void;
  readonly children: ReactNode;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const headingId = useId();

  return (
    <Box
      component="section"
      aria-labelledby={headingId}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: 4,
        minWidth: 0,
        // The details panel is a scrolling column; a card must not be squeezed by it.
        flexShrink: 0,
        borderRadius: '10px',
        border: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <Package size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
        <Typography
          id={headingId}
          variant="bodyStrong"
          component="h2"
          sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {title.kind === 'type' ? (
            <bdi>{title.type}</bdi>
          ) : (
            t(title.kind === 'orders' ? 'connections:card.orders' : 'connections:card.records')
          )}
        </Typography>
        <IconButton
          size="small"
          aria-label={t('connections:card.refresh')}
          onClick={onRefresh}
          sx={{ marginInlineStart: 'auto', color: 'text.secondary' }}
        >
          <RotateCcw size={14} aria-hidden="true" />
        </IconButton>
      </Box>
      {children}
    </Box>
  );
}

function LoadingLines({ label }: { readonly label: string }): ReactNode {
  return (
    <Box role="status" aria-label={label} aria-busy="true" sx={{ display: 'grid', gap: 2 }}>
      {['70%', '90%', '45%'].map((width) => (
        <Skeleton key={width} variant="rounded" width={width} height={12} aria-hidden="true" />
      ))}
    </Box>
  );
}

function Notice({
  tone,
  children,
}: {
  readonly tone: 'warning' | 'danger';
  readonly children: ReactNode;
}): ReactNode {
  const tokens = useSemanticTokens();
  const Icon = tone === 'warning' ? TriangleAlert : CircleAlert;

  return (
    <Box
      role={tone === 'warning' ? 'status' : 'alert'}
      sx={{
        display: 'flex',
        gap: 2,
        alignItems: 'flex-start',
        padding: 3,
        borderRadius: '6px',
        backgroundColor: tokens[`status.${tone}.tint`],
        color: tokens[`status.${tone}.text`],
        fontSize: 13,
        lineHeight: '20px',
      }}
    >
      <Icon size={16} aria-hidden="true" style={{ flexShrink: 0, marginBlockStart: 2 }} />
      <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {children}
      </Box>
    </Box>
  );
}

function RetryButton({ onClick }: { onClick(): void }): ReactNode {
  const t = useT();

  return (
    <Button
      size="small"
      variant="outlined"
      color="inherit"
      onClick={onClick}
      sx={{ alignSelf: 'flex-start' }}
    >
      {t('connections:card.tryAgain')}
    </Button>
  );
}

function SystemResult({
  result,
  title,
  identifier,
  number,
  onRetry,
}: {
  readonly result: ConnectionRecords;
  readonly title: CardTitle;
  readonly identifier: string | null;
  /** Set when this answers "Find by order number". */
  readonly number: string | undefined;
  onRetry(): void;
}): ReactNode {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <Typography
        variant="caption"
        component="h3"
        sx={{ fontWeight: 500, color: 'text.secondary', overflowWrap: 'anywhere' }}
      >
        <bdi>{result.name}</bdi>
      </Typography>
      <ResultBody
        result={result}
        orders={title.kind === 'orders'}
        identifier={identifier}
        number={number}
        onRetry={onRetry}
      />
    </Box>
  );
}

const quietSx = {
  fontSize: 13,
  lineHeight: '20px',
  color: 'text.secondary',
  overflowWrap: 'anywhere',
} as const;

function ResultBody({
  result,
  orders,
  identifier,
  number,
  onRetry,
}: {
  readonly result: ConnectionRecords;
  readonly orders: boolean;
  readonly identifier: string | null;
  readonly number: string | undefined;
  onRetry(): void;
}): ReactNode {
  const t = useT();

  if (result.status === 'empty') {
    return (
      <Typography sx={quietSx}>
        {number !== undefined
          ? t(orders ? 'connections:card.noOrderNumber' : 'connections:card.noRecordNumber', {
              number: isolate(number),
            })
          : identifier === null
            ? t(orders ? 'connections:card.noOrders' : 'connections:card.noRecords')
            : t(orders ? 'connections:card.noOrdersFor' : 'connections:card.noRecordsFor', {
                value: isolate(identifier),
              })}
      </Typography>
    );
  }

  if (result.status === 'error') {
    return <Failure code={result.code} orders={orders} onRetry={onRetry} />;
  }

  const records = newestFirst(result.records);

  return (
    <>
      <Box component="ul" sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {records.slice(0, RECORDS_SHOWN).map((entry, index) => (
          <RecordRow key={entry.id} record={entry} open={index === 0 || !entry.matched} />
        ))}
      </Box>
      {records.length > RECORDS_SHOWN ? (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('connections:card.more', { shown: RECORDS_SHOWN, total: records.length })}
        </Typography>
      ) : null}
    </>
  );
}

function Failure({
  code,
  orders,
  onRetry,
}: {
  readonly code: ConnectionErrorCode;
  readonly orders: boolean;
  onRetry(): void;
}): ReactNode {
  const t = useT();

  // Nothing was asked: there is nothing to retry, and nothing is wrong with the system.
  if (code === 'no_identifier') {
    return <Typography sx={quietSx}>{t('connections:card.noIdentifier')}</Typography>;
  }

  return (
    <>
      <Notice tone="danger">
        {`${t(`connections:card.reason.${code}`)} ${t(
          orders ? 'connections:card.notNoOrders' : 'connections:card.notNoRecords',
        )}`}
      </Notice>
      {code === 'unsupported' ? null : <RetryButton onClick={onRetry} />}
    </>
  );
}

function RecordRow({
  record,
  open,
}: {
  readonly record: LookedUpRecord;
  /** The newest record shows its fields; the older ones keep to their heading and date. */
  readonly open: boolean;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();
  const tokens = useSemanticTokens();
  const thisYear = new Date(record.date).getFullYear() === new Date().getFullYear();
  const heading = (
    <>
      <bdi>{record.type}</bdi>{' '}
      <Box component="bdi" sx={monoFontStyle}>
        {record.title}
      </Box>
    </>
  );

  return (
    <Box
      component="li"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        paddingBlock: 3,
        borderBlockStart: `1px solid ${tokens['bg.muted']}`,
        fontSize: 13,
        lineHeight: '20px',
        overflowWrap: 'anywhere',
      }}
    >
      {record.matched ? null : <Notice tone="warning">{t('connections:card.notMatched')}</Notice>}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
        <Box sx={{ fontWeight: 500, minWidth: 0 }}>
          {record.url === null ? (
            heading
          ) : (
            <MuiLink href={record.url} target="_blank" rel="noopener noreferrer" underline="hover">
              {heading}
              <Box component="span" sx={visuallyHidden}>
                {' '}
                {t('connections:card.newTab')}
              </Box>
            </MuiLink>
          )}
        </Box>
        {record.status === '' ? null : (
          <Box sx={{ marginInlineStart: 'auto', minWidth: 0 }}>
            <Pill tone={statusTone(record.status)} dot wrap>
              <bdi>{record.status}</bdi>
            </Pill>
          </Box>
        )}
      </Box>
      {open
        ? record.fields.map((field, index) => (
            // A system may repeat a label; its order is the identity.
            // biome-ignore lint/suspicious/noArrayIndexKey: the list is never reordered.
            <Box key={index}>
              <Box component="bdi" sx={{ color: 'text.secondary' }}>
                {field.label}
              </Box>{' '}
              <bdi>{field.value}</bdi>
            </Box>
          ))
        : null}
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {(thisYear ? formatDayMonth : formatDay)(record.date, locale)}
      </Typography>
    </Box>
  );
}

function FindByNumber({
  orders,
  busy,
  error,
  onFind,
  onChange,
}: {
  readonly orders: boolean;
  readonly busy: boolean;
  readonly error: Error | null;
  onFind(number: string): void;
  onChange(): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState('');
  const label = t(orders ? 'connections:card.findOrder' : 'connections:card.findRecord');

  if (!open) {
    return (
      <Button
        size="small"
        variant="text"
        color="inherit"
        startIcon={<Search size={14} aria-hidden="true" />}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
    );
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (number.trim() !== '') {
      onFind(number.trim());
    }
  };
  const message =
    error === null
      ? null
      : isAuthError(error) && error.code === 'rate-limited'
        ? t('connections:card.numberLimit')
        : isConnectionsError(error) && error.reason === 'connection-contact-anonymised'
          ? t('connections:refusals.connection-contact-anonymised')
          : t('connections:card.numberFailed');

  return (
    <Box component="form" onSubmit={submit} sx={{ display: 'flex', flexDirection: 'column' }}>
      <Typography
        component="label"
        htmlFor={id}
        sx={{ fontSize: 13, fontWeight: 500, lineHeight: '20px', marginBlockEnd: '6px' }}
      >
        {t(orders ? 'connections:card.orderNumber' : 'connections:card.recordNumber')}
      </Typography>
      <Box sx={{ display: 'flex', gap: 2 }}>
        <TextField
          id={id}
          size="small"
          autoFocus
          value={number}
          error={message !== null}
          onChange={(event) => {
            setNumber(event.target.value);
            onChange();
          }}
          slotProps={{
            htmlInput: {
              dir: 'auto',
              maxLength: 100,
              'aria-invalid': message !== null,
              'aria-describedby': message === null ? undefined : `${id}-error`,
            },
          }}
          sx={{ flexGrow: 1, minWidth: 0 }}
        />
        <Button type="submit" variant="outlined" color="inherit" disabled={busy}>
          {t('connections:card.search')}
        </Button>
      </Box>
      {message === null ? null : (
        <Typography
          id={`${id}-error`}
          role="alert"
          variant="caption"
          sx={{ marginBlockStart: '6px', color: tokens['status.danger.text'] }}
        >
          {message}
        </Typography>
      )}
    </Box>
  );
}
