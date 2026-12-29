import {
  type Connection,
  connectionTestRequestSchema,
  type IdentifierKind,
} from '@helpdock/schemas';
import { Box, TextField } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { Field } from '../../../ui/field.tsx';
import { latinNumbering } from '../../../ui/format.js';
import { TextInput } from './fields.tsx';
import { problemKey } from './problem-key.js';
import { connectionsKey } from './queries.js';

/**
 * "Try it": looks up one identifier the admin types, of a kind the system
 * searches by. The submit button lives in the dialog's actions and names this
 * form, so the board's row of buttons stays one row.
 */
export function TryIt({
  connection,
  formId,
  onBusyChange,
  onTested,
}: {
  readonly connection: Connection;
  readonly formId: string;
  onBusyChange(busy: boolean): void;
  /** Whether the last test that ran got an answer from the system. */
  onTested?(ok: boolean): void;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const kindId = useId();
  const [kind, setKind] = useState<IdentifierKind>(
    connection.searchesBy.includes('email') ? 'email' : (connection.searchesBy[0] ?? 'email'),
  );
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);

  const test = useMutation({
    mutationFn: () => api.testConnection(brand.id, connection.id, { kind, value: value.trim() }),
    onMutate: () => onBusyChange(true),
    onSuccess: (result) => onTested?.(result.outcome === 'ok'),
    onError: () => onTested?.(false),
    onSettled: async () => {
      onBusyChange(false);
      // A test changes the connection's status.
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id) });
    },
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const valid = connectionTestRequestSchema.safeParse({ kind, value }).success;
    setInvalid(!valid);
    if (valid) {
      test.mutate();
    } else {
      test.reset();
    }
  };

  const result = test.data;
  const seconds = new Intl.NumberFormat(latinNumbering(locale), {
    maximumFractionDigits: 1,
  }).format((result?.durationMs ?? 0) / 1000);

  return (
    <Box
      component="form"
      id={formId}
      noValidate
      onSubmit={submit}
      sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}
    >
      {connection.searchesBy.length > 1 ? (
        <Field id={kindId} label={t('connections:settings.test.kind')}>
          <TextField
            id={kindId}
            select
            size="small"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as IdentifierKind);
              setInvalid(false);
              test.reset();
            }}
            // Native, so the Field's `<label for>` names it.
            slotProps={{ select: { native: true } }}
          >
            {connection.searchesBy.map((option) => (
              <option key={option} value={option}>
                {t(`connections:settings.test.kinds.${option}`)}
              </option>
            ))}
          </TextField>
        </Field>
      ) : null}
      <TextInput
        label={t(`connections:settings.test.values.${kind}`)}
        value={value}
        onChange={(next) => {
          setValue(next);
          setInvalid(false);
          test.reset();
        }}
        maxLength={320}
        dir="ltr"
        error={invalid ? t(`connections:settings.test.valueInvalid.${kind}`) : undefined}
      />
      {result?.outcome === 'ok' ? (
        <AlertBanner tone="success">
          {result.records > 0
            ? t('connections:settings.test.found', { count: result.records, seconds })
            : result.recentOnlyDays === undefined
              ? t('connections:settings.test.foundNone', { seconds })
              : t('connections:settings.test.foundNoneRecent', {
                  seconds,
                  days: result.recentOnlyDays,
                })}
        </AlertBanner>
      ) : null}
      {result?.outcome === 'error' && result.code !== null ? (
        <AlertBanner tone="danger">{t(problemKey(connection.kind, result.code))}</AlertBanner>
      ) : null}
      {test.isError ? (
        <AlertBanner tone="danger">{t('connections:settings.failed')}</AlertBanner>
      ) : null}
    </Box>
  );
}
