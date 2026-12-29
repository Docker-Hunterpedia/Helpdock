import type { Connection, ConnectionKind } from '@helpdock/schemas';
import { type LucideIcon, Server, Store } from 'lucide-react';
import type { ReactNode } from 'react';
import { OwnSystemSetup } from './own-system-setup.tsx';

export interface SetupProps {
  /** A connection that is waiting to be connected, or `null` to add one. */
  readonly connection: Connection | null;
  onClose(): void;
}

export interface ConnectableKind {
  readonly Setup: (props: SetupProps) => ReactNode;
  /** An admin types this system's address, and may change it with a new secret. */
  readonly editableAddress: boolean;
}

/**
 * The systems this release can connect. A new connector adds an entry here, its
 * setup form and its `connections:settings.kindHints` text; the type asks for
 * the form, and the chooser's translation key asks for the text. A system
 * without an entry is not offered.
 */
export const CONNECTABLE_KINDS = {
  custom: { Setup: OwnSystemSetup, editableAddress: true },
} satisfies Partial<Record<ConnectionKind, ConnectableKind>>;

export type ConnectableKindId = keyof typeof CONNECTABLE_KINDS;

export const connectable = (kind: ConnectionKind): ConnectableKind | undefined =>
  (CONNECTABLE_KINDS as Partial<Record<ConnectionKind, ConnectableKind>>)[kind];

export const kindIcon = (kind: ConnectionKind): LucideIcon => (kind === 'custom' ? Server : Store);
