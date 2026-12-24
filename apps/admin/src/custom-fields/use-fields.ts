import { type CustomFieldDef, resolveCustomerIdLabel } from '@helpdock/schemas';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../app/i18n.js';
import { usePreferences } from '../app/providers.tsx';
import { useOptionalBrandId, useSession, useTicketingApi } from '../auth/session.tsx';
import { fieldsFor, seesHiddenFields } from './choices.js';

/**
 * The brand's definitions, under the one query key every screen reads them by,
 * so a contact, a ticket and the Settings tab share the read.
 */
const useDefinitions = () => {
  const api = useTicketingApi();
  const brandId = useOptionalBrandId();

  return useQuery({
    queryKey: ['custom-fields', brandId],
    queryFn: () => api.customFields(brandId ?? ''),
    enabled: brandId !== null,
  });
};

/** The contact fields this reader may see (M23-01), and how the read of them stands. */
export function useContactFields(): {
  readonly fields: readonly CustomFieldDef[];
  readonly isPending: boolean;
  readonly isError: boolean;
} {
  const session = useSession();
  const query = useDefinitions();

  return {
    fields: fieldsFor(query.data?.fields ?? [], 'contact', seesHiddenFields(session.user.role)),
    isPending: query.isPending,
    isError: query.isError,
  };
}

/** Every ticket field, for the rule builder, whose own options carry no choices. */
export function useTicketFieldDefs(): readonly CustomFieldDef[] {
  return useDefinitions().data?.fields.filter((def) => def.target === 'ticket') ?? [];
}

export function useTicketFieldDef(key: string | undefined): CustomFieldDef | undefined {
  return useTicketFieldDefs().find((def) => def.key === key);
}

/** The brand's name for "Customer id" (M23-02), or `null` while it has none of its own. */
export function useOwnCustomerIdLabel(): string | null {
  const { locale } = usePreferences();
  const label = useDefinitions().data?.customerIdLabel;

  return label === undefined ? null : resolveCustomerIdLabel(label, locale);
}

export function useCustomerIdLabel(): string {
  const t = useT();

  return useOwnCustomerIdLabel() ?? t('contacts:details.customerId');
}
