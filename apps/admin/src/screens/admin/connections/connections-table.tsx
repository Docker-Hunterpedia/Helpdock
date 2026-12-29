import type { Connection, ConnectionStatus, DepartmentSummary } from '@helpdock/schemas';
import {
  Box,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { Pencil, Plug, Send, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../../app/i18n.js';
import { usePreferences } from '../../../app/providers.tsx';
import { useSemanticTokens } from '../../../app/tokens.js';
import { ActionsMenu, type MenuAction } from '../../../ui/actions-menu.tsx';
import { visuallyHidden } from '../../../ui/visually-hidden.js';
import { Pill } from '../../tickets/badges.tsx';
import { headCellSx } from '../developers/card.tsx';
import { relativeTime } from '../developers/format.js';
import { connectable, kindIcon } from './kinds.tsx';
import { problemKey } from './problem-key.js';

/** The list of `Admin/Connections`: each system, who reads it and how it is doing. */

export interface ConnectionActions {
  onSetUp(connection: Connection): void;
  onEdit(connection: Connection): void;
  onTest(connection: Connection): void;
  onDisconnect(connection: Connection): void;
}

const STATUS_TONE: Readonly<Record<ConnectionStatus, 'success' | 'warning' | 'neutral'>> = {
  connected: 'success',
  pending: 'neutral',
  needs_auth: 'warning',
  error: 'warning',
};

export function ConnectionsTable({
  connections,
  departments,
  actions,
}: {
  readonly connections: readonly Connection[];
  /** Undefined until they are read, so a department is not called deleted too early. */
  readonly departments: readonly DepartmentSummary[] | undefined;
  readonly actions: ConnectionActions;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const head = headCellSx(tokens);

  return (
    <TableContainer
      sx={{
        borderRadius: '10px',
        border: `1px solid ${tokens['border.default']}`,
        backgroundColor: tokens['bg.surface'],
      }}
    >
      <Table size="small" aria-label={t('connections:settings.table.label')} sx={{ minWidth: 720 }}>
        <TableHead>
          <TableRow sx={{ height: 36, backgroundColor: tokens['bg.muted'] }}>
            <TableCell sx={head}>{t('connections:settings.table.system')}</TableCell>
            <TableCell sx={head}>{t('connections:settings.table.agents')}</TableCell>
            <TableCell sx={head}>{t('connections:settings.table.assistant')}</TableCell>
            <TableCell sx={head}>{t('connections:settings.table.status')}</TableCell>
            <TableCell sx={head}>
              <Box component="span" sx={visuallyHidden}>
                {t('connections:settings.table.actions')}
              </Box>
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {connections.map((connection) => (
            <Row
              key={connection.id}
              connection={connection}
              departments={departments}
              actions={actions}
            />
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function Row({
  connection,
  departments,
  actions,
}: {
  readonly connection: Connection;
  readonly departments: readonly DepartmentSummary[] | undefined;
  readonly actions: ConnectionActions;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();
  const tokens = useSemanticTokens();
  const Icon = kindIcon(connection.kind);
  const host = URL.parse(connection.baseUrl)?.host ?? connection.baseUrl;

  const agents = (): string => {
    if (!connection.showToAgents) {
      return t('connections:settings.table.off');
    }
    if (connection.departmentIds.length === 0) {
      return t('connections:settings.table.allDepartments');
    }
    if (departments === undefined) {
      return '';
    }
    const names = departments
      .filter((department) => connection.departmentIds.includes(department.id))
      .map((department) => department.name);
    return names.length === 0
      ? t('connections:settings.table.noDepartment')
      : new Intl.ListFormat(locale, { type: 'unit', style: 'short' }).format(names);
  };

  const detail = (): string => {
    if (connection.lastErrorCode !== null) {
      return t(problemKey(connection.kind, connection.lastErrorCode));
    }
    if (connection.status === 'pending') {
      return t('connections:settings.table.notConfirmed');
    }
    return connection.lastLookupAt === null
      ? t('connections:settings.table.noLookup')
      : t('connections:settings.table.lastLookup', {
          when: relativeTime(connection.lastLookupAt, Date.now(), locale),
        });
  };

  const menu: MenuAction[] = [
    ...(connection.status === 'pending' && connectable(connection.kind) !== undefined
      ? [
          {
            id: 'set-up',
            label: t('connections:settings.menu.setUp'),
            icon: Plug,
            onSelect: () => actions.onSetUp(connection),
          },
        ]
      : []),
    {
      id: 'edit',
      label: t('connections:settings.menu.edit'),
      icon: Pencil,
      onSelect: () => actions.onEdit(connection),
    },
    // A shop not yet confirmed has nothing a test could ask.
    ...(connection.searchesBy.length > 0 &&
    !(connectable(connection.kind)?.editableAddress === false && connection.status === 'pending')
      ? [
          {
            id: 'test',
            label: t('connections:settings.menu.test'),
            icon: Send,
            onSelect: () => actions.onTest(connection),
          },
        ]
      : []),
    {
      id: 'disconnect',
      label: t('connections:settings.menu.disconnect'),
      icon: Trash2,
      tone: 'danger',
      dividerBefore: true,
      onSelect: () => actions.onDisconnect(connection),
    },
  ];

  return (
    <TableRow>
      <TableCell sx={{ paddingBlock: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <Box
            aria-hidden="true"
            sx={{
              width: 32,
              height: 32,
              flexShrink: 0,
              borderRadius: '6px',
              display: 'grid',
              placeItems: 'center',
              backgroundColor: tokens['bg.muted'],
              color: tokens['text.secondary'],
            }}
          >
            <Icon size={16} />
          </Box>
          <Box sx={{ minWidth: 0, maxWidth: 240, overflowWrap: 'anywhere' }}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>
              <bdi>{connection.name}</bdi>
            </Typography>
            <Typography variant="caption" component="p" sx={{ color: 'text.secondary' }}>
              {t(`connections:settings.kinds.${connection.kind}`)}
              {' · '}
              <bdi dir="ltr">{host}</bdi>
            </Typography>
            {connectable(connection.kind)?.notYetTested === true ? (
              <Typography variant="caption" component="p" sx={{ color: 'text.secondary' }}>
                {t('connections:settings.notTested')}
              </Typography>
            ) : null}
          </Box>
        </Box>
      </TableCell>
      <TableCell>{agents()}</TableCell>
      <TableCell>
        {t(
          connection.useInAutoReply
            ? 'connections:settings.table.on'
            : 'connections:settings.table.off',
        )}
      </TableCell>
      <TableCell sx={{ maxWidth: 260, paddingBlock: 3 }}>
        <Pill tone={STATUS_TONE[connection.status]} dot>
          {t(`connections:settings.status.${connection.status}`)}
        </Pill>
        <Typography
          variant="caption"
          component="p"
          sx={{ color: 'text.secondary', marginBlockStart: 1 }}
        >
          {detail()}
        </Typography>
      </TableCell>
      <TableCell sx={{ textAlign: 'end' }}>
        <ActionsMenu
          items={menu}
          label={t('connections:settings.table.actionsFor', { name: connection.name })}
          menuLabel={t('connections:settings.table.actionsFor', { name: connection.name })}
        />
      </TableCell>
    </TableRow>
  );
}
