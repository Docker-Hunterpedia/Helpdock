import { type CustomFieldDef, customValueSchema } from '@helpdock/schemas';
import { type CustomDraft, draftChanges, draftOf, valueOfDraft } from '../tickets/custom-values.js';

/**
 * What the contact form sends for the brand's fields (M23-01), and what stops
 * it from being sent. A create sends every value that is filled in; an edit
 * sends the keys that changed, `null` for one that was emptied.
 */

export type ContactDrafts = Readonly<Record<string, CustomDraft>>;

export type CustomProblem = 'required' | 'invalid';

export const draftFor = (
  def: CustomFieldDef,
  drafts: ContactDrafts,
  stored: Readonly<Record<string, unknown>>,
): CustomDraft => drafts[def.key] ?? draftOf(def, stored[def.key]);

export const createCustomValues = (
  fields: readonly CustomFieldDef[],
  drafts: ContactDrafts,
): Record<string, unknown> =>
  Object.fromEntries(
    fields.flatMap((def) => {
      const value = valueOfDraft(def, draftFor(def, drafts, {}));
      // An unticked box is an answer only where the brand asks for one.
      const skipped = value === null || (value === false && !def.required);

      return skipped ? [] : [[def.key, value]];
    }),
  );

export const changedCustomValues = (
  fields: readonly CustomFieldDef[],
  stored: Readonly<Record<string, unknown>>,
  drafts: ContactDrafts,
): Record<string, unknown> =>
  Object.fromEntries(
    fields.flatMap((def) => {
      const draft = draftFor(def, drafts, stored);

      return draftChanges(def, stored[def.key], draft) ? [[def.key, valueOfDraft(def, draft)]] : [];
    }),
  );

/**
 * The problems of the values about to be sent, in field order. Only what is
 * sent is checked, so an edit is never held up by what an old contact lacks.
 */
export const customProblems = (
  fields: readonly CustomFieldDef[],
  sent: Readonly<Record<string, unknown>>,
  { creating }: { readonly creating: boolean },
): ReadonlyMap<string, CustomProblem> =>
  new Map(
    fields.flatMap((def): [string, CustomProblem][] => {
      if (!Object.hasOwn(sent, def.key)) {
        return creating && def.required && def.type !== 'checkbox' ? [[def.key, 'required']] : [];
      }
      const value = sent[def.key];
      if (value === null) {
        return def.required ? [[def.key, 'required']] : [];
      }

      return customValueSchema(def).safeParse(value).success ? [] : [[def.key, 'invalid']];
    }),
  );
