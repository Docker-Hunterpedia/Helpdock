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
 * The systems this release can connect. A new connector adds an entry here and
 * its setup form; a system without one is not offered.
 */
export const CONNECTABLE_KINDS: Partial<Record<ConnectionKind, ConnectableKind>> = {
  custom: { Setup: OwnSystemSetup, editableAddress: true },
};

export const kindIcon = (kind: ConnectionKind): LucideIcon => (kind === 'custom' ? Server : Store);
