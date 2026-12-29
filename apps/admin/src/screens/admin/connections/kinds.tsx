import type { Connection, ConnectionKind } from '@helpdock/schemas';
import { type LucideIcon, Server, Store } from 'lucide-react';
import type { ReactNode } from 'react';
import { OwnSystemSetup } from './own-system-setup.tsx';
import { SallaSetup } from './salla-setup.tsx';
import { ShopifySetup } from './shopify-setup.tsx';
import { WooCommerceSetup } from './woocommerce-setup.tsx';
import { ZidSetup } from './zid-setup.tsx';

export interface SetupProps {
  /** A connection that is waiting to be connected, or `null` to add one. */
  readonly connection: Connection | null;
  /** The owner pressed Deny on their own site and came back. */
  readonly denied?: boolean;
  onClose(): void;
}

export interface ConnectableKind {
  readonly Setup: (props: SetupProps) => ReactNode;
  /** An admin types this system's address, and may change it with a new secret. */
  readonly editableAddress: boolean;
  /** Built from the vendor's documentation, and said so to the admin. */
  readonly notYetTested?: boolean;
}

/**
 * The systems this release can connect. A new connector adds an entry here, its
 * setup form and its `connections:settings.kindHints` text; the type asks for
 * the form, and the chooser's translation key asks for the text. A system
 * without an entry is not offered.
 */
export const CONNECTABLE_KINDS = {
  woocommerce: { Setup: WooCommerceSetup, editableAddress: false },
  shopify: { Setup: ShopifySetup, editableAddress: false, notYetTested: true },
  zid: { Setup: ZidSetup, editableAddress: false, notYetTested: true },
  salla: { Setup: SallaSetup, editableAddress: false, notYetTested: true },
  custom: { Setup: OwnSystemSetup, editableAddress: true },
} satisfies Partial<Record<ConnectionKind, ConnectableKind>>;

export type ConnectableKindId = keyof typeof CONNECTABLE_KINDS;

export const connectable = (kind: ConnectionKind): ConnectableKind | undefined =>
  (CONNECTABLE_KINDS as Partial<Record<ConnectionKind, ConnectableKind>>)[kind];

export const kindIcon = (kind: ConnectionKind): LucideIcon => (kind === 'custom' ? Server : Store);
