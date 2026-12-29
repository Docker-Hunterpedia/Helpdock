import { connectionCreateRequestSchema, WEBHOOK_SECRET_PREFIX } from '@helpdock/schemas';
import { useT } from '../../../app/i18n.js';
import { isConnectionsError } from '../../../connections/api.js';

export interface AddressErrors {
  readonly name?: string | undefined;
  readonly address?: string | undefined;
}

/** A secret for a new address: 32 random bytes, in the shape the api issues. */
export const newSigningSecret = (): string =>
  `${WEBHOOK_SECRET_PREFIX}${Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')}`;

export type AddressProblem = 'invalid' | 'insecure';

/** What the browser can tell about an address; the api decides the rest. */
export const addressProblem = (value: string): AddressProblem | null => {
  const address = value.trim();
  if (!connectionCreateRequestSchema.shape.baseUrl.safeParse(address).success) {
    return 'invalid';
  }
  return new URL(address).protocol === 'https:' ? null : 'insecure';
};

export const useFieldMessages = () => {
  const t = useT();

  return {
    name: (value: string): string | undefined =>
      value.trim() === '' ? t('connections:settings.errors.nameRequired') : undefined,
    address: (value: string): string | undefined => {
      const problem = addressProblem(value);
      if (problem === null) {
        return undefined;
      }
      return problem === 'insecure'
        ? t('connections:refusals.connection-https-required')
        : t('connections:settings.errors.addressInvalid');
    },
    /** The sentence for a refused save, under the address when it is about the address. */
    refusal: (error: unknown): { readonly onAddress: boolean; readonly message: string } => {
      if (!isConnectionsError(error)) {
        return { onAddress: false, message: t('connections:settings.failed') };
      }
      const onAddress =
        error.reason === 'connection-https-required' ||
        error.reason === 'connection-destination-blocked';
      const message =
        error.reason === 'connection-destination-blocked' && error.address === undefined
          ? t('connections:refusals.connection-destination-blocked-unknown')
          : t(`connections:refusals.${error.reason}`, { address: error.address ?? '' });
      return { onAddress, message };
    },
  };
};
