import type { ContactDuplicateReason, ContactIdentityKind } from '@helpdock/schemas';
import { useT } from '../../app/i18n.js';
import { useCustomerIdLabel, useOwnCustomerIdLabel } from '../../custom-fields/use-fields.js';

/**
 * The words the contact screens use for `external_id`, which a brand may call by
 * its own name (M23-02).
 */

/** What a kind of identifier is called, on its own. */
export function useChannelLabel(): (kind: ContactIdentityKind) => string {
  const t = useT();
  const customerId = useCustomerIdLabel();

  return (kind) => (kind === 'external' ? customerId : t(`contacts:channel.${kind}`));
}

/** The name inside a sentence, where the default one is written in lower case. */
export function useCustomerIdInSentence(): string {
  const t = useT();

  return useOwnCustomerIdLabel() ?? t('contacts:mergeWith.customerId');
}

/** Why two contacts are suggested as one person. */
export function useDuplicateReason(): (reason: ContactDuplicateReason) => string {
  const t = useT();
  const customerId = useCustomerIdInSentence();

  return (reason) => t(`contacts:duplicates.reason.${reason}`, { customerId });
}
