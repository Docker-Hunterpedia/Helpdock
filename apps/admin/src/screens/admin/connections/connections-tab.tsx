import type { Connection, ConnectionKind } from '@helpdock/schemas';
import { Box, Button, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plug, Plus } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useT } from '../../../app/i18n.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { EmptyState } from '../../../shell/empty-state.tsx';
import { PageHeader } from '../../../shell/page-header.tsx';
import { useDepartmentsQuery } from '../../../ticketing/use-departments.js';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { ConfirmDialog } from '../../../ui/confirm-dialog.tsx';
import { LoadingSkeleton } from '../../../ui/loading-skeleton.tsx';
import { useToast } from '../../../ui/toasts.tsx';
import { isolate } from '../../tickets/format.js';
import { ChooseSystemDialog } from './choose-dialog.tsx';
import { ConnectionsTable } from './connections-table.tsx';
import { EditConnectionDialog } from './edit-dialog.tsx';
import { connectable } from './kinds.tsx';
import { connectionsKey } from './queries.js';
import { TestDialog } from './test-dialog.tsx';

/**
 * Settings › Brand › Connected systems (M24-07, `Admin/Connections`), for the
 * brand's Admin (`brand:manage`): the list, adding a system, testing one,
 * changing it and disconnecting it.
 */

type Open =
  | { readonly kind: 'choose' }
  | {
      readonly kind: 'setup';
      readonly system: ConnectionKind;
      readonly connection: Connection | null;
      readonly denied?: boolean;
    }
  | { readonly kind: 'edit' | 'test' | 'disconnect'; readonly connection: Connection };

export function ConnectionsTab(): ReactNode {
  const t = useT();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const toast = useToast();
  const limitId = useId();
  const [open, setOpen] = useState<Open | null>(null);

  const list = useQuery({
    queryKey: connectionsKey(brand.id),
    queryFn: () => api.connections(brand.id),
  });
  const departmentList = useDepartmentsQuery(brand.id);
  const departments = departmentList.data?.departments;

  // Where a shop sends its owner back after Approve or Deny (M24-03).
  const [params, setParams] = useSearchParams();
  const returned = params.get('woocommerce');
  const denied = params.get('success') === '0';
  const listed = list.data?.connections;
  useEffect(() => {
    if (returned === null || listed === undefined) {
      return;
    }
    const connection = listed.find((row) => row.id === returned && row.status === 'pending');
    if (connection !== undefined) {
      setOpen({ kind: 'setup', system: connection.kind, connection, denied });
    }
    setParams({}, { replace: true });
  }, [returned, denied, listed, setParams]);

  const remove = useMutation({
    mutationFn: (connection: Connection) => api.removeConnection(brand.id, connection.id),
    onSuccess: async (_result, connection) => {
      setOpen(null);
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id) });
      toast({
        tone: 'success',
        message: t('connections:settings.toast.removed', { name: isolate(connection.name) }),
      });
    },
    onError: () => toast({ tone: 'danger', message: t('connections:settings.failed') }),
  });

  const close = (): void => setOpen(null);
  const connections = list.data?.connections ?? [];
  const atLimit = list.data !== undefined && connections.length >= list.data.limit;
  const addButton = (
    <Button
      variant="contained"
      startIcon={<Plus size={16} aria-hidden="true" />}
      disabled={atLimit}
      aria-describedby={atLimit ? limitId : undefined}
      onClick={() => setOpen({ kind: 'choose' })}
    >
      {t('connections:settings.add')}
    </Button>
  );
  const Setup = open?.kind === 'setup' ? connectable(open.system)?.Setup : undefined;

  return (
    <>
      <PageHeader
        title={t('brand:tabs.connections')}
        caption={t('brand:subtitles.connections')}
        action={connections.length === 0 ? undefined : addButton}
      />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {list.isError ? (
          <AlertBanner tone="danger">{t('connections:settings.loadFailed')}</AlertBanner>
        ) : null}
        {atLimit ? (
          <Typography id={limitId} variant="caption" sx={{ color: 'text.secondary' }}>
            {t('connections:settings.atLimit', { limit: list.data?.limit })}
          </Typography>
        ) : null}
        {list.isPending ? <LoadingSkeleton rows={3} /> : null}
        {list.isSuccess && connections.length === 0 ? (
          <EmptyState
            icon={Plug}
            heading={t('connections:settings.empty.heading')}
            body={t('connections:settings.empty.body')}
            action={addButton}
          />
        ) : null}
        {connections.length > 0 ? (
          <ConnectionsTable
            connections={connections}
            departments={departments}
            actions={{
              onSetUp: (connection) =>
                setOpen({ kind: 'setup', system: connection.kind, connection }),
              onEdit: (connection) => setOpen({ kind: 'edit', connection }),
              onTest: (connection) => setOpen({ kind: 'test', connection }),
              onDisconnect: (connection) => setOpen({ kind: 'disconnect', connection }),
            }}
          />
        ) : null}
      </Box>

      {open?.kind === 'choose' ? (
        <ChooseSystemDialog
          onClose={close}
          onChoose={(system) => setOpen({ kind: 'setup', system, connection: null })}
        />
      ) : null}
      {open?.kind === 'setup' && Setup !== undefined ? (
        <Setup connection={open.connection} denied={open.denied === true} onClose={close} />
      ) : null}
      {open?.kind === 'edit' ? (
        <EditConnectionDialog
          connection={open.connection}
          departments={departments}
          departmentsFailed={departmentList.isError}
          onRetryDepartments={() => void departmentList.refetch()}
          onClose={close}
          onMoved={(connection) => setOpen({ kind: 'setup', system: connection.kind, connection })}
        />
      ) : null}
      {open?.kind === 'test' ? <TestDialog connection={open.connection} onClose={close} /> : null}
      <ConfirmDialog
        open={open?.kind === 'disconnect'}
        title={t('connections:settings.remove.title', {
          name: open?.kind === 'disconnect' ? isolate(open.connection.name) : '',
        })}
        body={t('connections:settings.remove.body')}
        confirmLabel={t('connections:settings.remove.confirm')}
        destructive
        busy={remove.isPending}
        onClose={close}
        onConfirm={() => {
          if (open?.kind === 'disconnect') {
            remove.mutate(open.connection);
          }
        }}
      />
    </>
  );
}
