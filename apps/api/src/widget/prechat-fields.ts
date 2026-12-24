import type { CustomFieldType } from '@helpdock/schemas';

/**
 * Whether the widget's pre-chat form may ask a custom field of this type. A
 * `person` names staff, whom a visitor cannot pick (M14-27); a `country` needs a
 * picker the widget does not have (M23-03).
 */
export const canBeAskedInPrechat = (type: CustomFieldType): boolean =>
  type !== 'person' && type !== 'country';
