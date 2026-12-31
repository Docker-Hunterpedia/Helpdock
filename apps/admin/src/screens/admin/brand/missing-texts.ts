import type { CustomerLocale } from '@helpdock/i18n';
import type { BrandTextKind, EnabledBrandLanguage } from '@helpdock/schemas';
import {
  aiRoute,
  automationRoute,
  channelsRoute,
  helpCenterRoute,
  telegramBotRoute,
  ticketingRoute,
} from '../../../app/route-paths.js';

/** Where a kind of brand text is written, as the dialog names it under each row. */
export type TextPlace =
  | 'widget'
  | 'email'
  | 'webForm'
  | 'telegram'
  | 'assistant'
  | 'departments'
  | 'fields'
  | 'articles'
  | 'helpCenterSettings'
  | 'macros';

export type MissingText = EnabledBrandLanguage['missingTexts'][number];

interface Destination {
  readonly place: TextPlace;
  /** The form, or the record on it where the screen can be addressed that way. */
  path(id: string | null): { readonly pathname: string; readonly params: Record<string, string> };
}

const at = (pathname: string, params: Record<string, string> = {}) => ({ pathname, params });

const named = (pathname: string, key: string, id: string | null, prefix = '') =>
  at(pathname, id === null ? {} : { [key]: `${prefix}${id}` });

const DESTINATIONS: Readonly<Record<BrandTextKind, Destination>> = {
  chat_greeting: { place: 'widget', path: () => at(channelsRoute('widget')) },
  email_acknowledgment: {
    place: 'email',
    path: () => at(channelsRoute('outgoing'), { template: 'acknowledgment' }),
  },
  email_out_of_hours: {
    place: 'email',
    path: () => at(channelsRoute('outgoing'), { template: 'outOfHours' }),
  },
  web_form_thank_you: { place: 'webForm', path: () => at(channelsRoute('web-form')) },
  ai_handoff: { place: 'assistant', path: () => at(aiRoute('assistant')) },
  telegram_welcome: {
    place: 'telegram',
    path: (id) => at(id === null ? channelsRoute('telegram') : telegramBotRoute(id)),
  },
  department_name: {
    place: 'departments',
    path: (id) => named(ticketingRoute('departments'), 'id', id),
  },
  field_label: { place: 'fields', path: (id) => named(ticketingRoute('custom-fields'), 'id', id) },
  category_name: {
    place: 'articles',
    path: (id) => named(helpCenterRoute('articles'), 'edit', id, 'category:'),
  },
  category_description: {
    place: 'articles',
    path: (id) => named(helpCenterRoute('articles'), 'edit', id, 'category:'),
  },
  section_name: {
    place: 'articles',
    path: (id) => named(helpCenterRoute('articles'), 'edit', id, 'section:'),
  },
  help_center_link: { place: 'helpCenterSettings', path: () => at(helpCenterRoute('settings')) },
  canned_response: { place: 'macros', path: (id) => named(automationRoute('macros'), 'id', id) },
  macro: { place: 'macros', path: (id) => named(automationRoute('macros'), 'id', id) },
};

export const placeOf = (kind: BrandTextKind): TextPlace => DESTINATIONS[kind].place;

/** The address "Write it" opens, with the language to open the form on. */
export const writeItPath = (text: MissingText, language: CustomerLocale): string => {
  const { pathname, params } = DESTINATIONS[text.kind].path(text.id);

  return `${pathname}?${new URLSearchParams({ ...params, lang: language }).toString()}`;
};
