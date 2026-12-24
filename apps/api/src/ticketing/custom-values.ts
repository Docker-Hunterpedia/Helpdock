import {
  accounts,
  contacts,
  customFieldDefs,
  type DbTransaction,
  tickets,
  userBrandRoles,
  users,
} from '@helpdock/db';
import type { CustomFieldRule, CustomFieldTarget } from '@helpdock/schemas';
import { customValuesSchema, mergeCustomValues } from '@helpdock/schemas';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';

/**
 * The one way a `custom jsonb` value is written (M1-06).
 *
 * Custom field values are not shaped by the database — they live in one jsonb
 * column, which is what makes reading a ticket one row instead of eleven — so
 * the shape is enforced here, on every write, against the brand's own
 * definitions. `@helpdock/schemas/custom-fields` owns the rules; this file is
 * what reads the definitions inside the request's transaction and turns a
 * failure into a 400 rather than a 500.
 *
 * The read is not filtered by brand: the request's transaction carries
 * `app.brand_ids` and the policy on `custom_field_defs` applies it, as it does
 * to every other query in this app.
 *
 * Three callers, one function: `POST /tickets`, `PATCH /tickets/:id` and the
 * contact and account patches. A second spelling of "validate the custom
 * object" would be a second answer to what a brand's fields mean.
 */

export interface ParseCustomOptions {
  /** A create by an Agent: a required field hidden from Agents is not asked of them (M23-01). */
  readonly asAgent?: boolean;
  /**
   * `true` for a patch: absent keys are left alone and `required` is not
   * enforced. `false` for a create, where every required field has to arrive.
   */
  readonly partial: boolean;
}

/** The brand's definitions for one target, in the order the editor shows them. */
export const readFieldRules = async (
  tx: DbTransaction,
  target: CustomFieldTarget,
): Promise<(CustomFieldRule & { readonly agentVisible: boolean })[]> => {
  const rows = await tx
    .select({
      key: customFieldDefs.key,
      type: customFieldDefs.type,
      options: customFieldDefs.options,
      required: customFieldDefs.required,
      agentVisible: customFieldDefs.agentVisible,
    })
    .from(customFieldDefs)
    .where(eq(customFieldDefs.target, target))
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.key));

  return rows;
};

/**
 * A readable sentence from a Zod failure, naming the field that was wrong.
 *
 * The messages are English and are for the log and for `curl`; nothing a person
 * reads in the admin is built from them. What the *screen* needs is which field
 * failed, and that is what the path carries.
 */
const describe = (error: z.ZodError): string =>
  error.issues
    .map((issue) => {
      const field = issue.path.join('.');
      return field === '' ? issue.message : `${field}: ${issue.message}`;
    })
    .join('; ');

/** The staff of the request's brand among `ids`: roles are tenant rows, so the transaction's policy is the brand filter. */
export const brandStaffAmong = async (
  tx: DbTransaction,
  ids: readonly string[],
): Promise<Set<string>> => {
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await tx
    .select({ id: userBrandRoles.userId })
    .from(userBrandRoles)
    .innerJoin(users, eq(users.id, userBrandRoles.userId))
    .where(
      and(inArray(userBrandRoles.userId, [...ids]), inArray(users.status, ['active', 'invited'])),
    );

  return new Set(rows.map((row) => row.id));
};

/**
 * A `person` value names a staff member of the brand (M14-27). The schema can
 * only say it is an id; this is the half that needs the database, and it runs
 * on every write path that goes through {@link parseCustomValues}.
 */
const assertPeopleInBrand = async (
  tx: DbTransaction,
  rules: readonly CustomFieldRule[],
  values: Record<string, unknown>,
): Promise<void> => {
  const named = rules.flatMap((rule) => {
    const value = values[rule.key];

    return rule.type === 'person' && typeof value === 'string'
      ? [{ key: rule.key, id: value }]
      : [];
  });
  const members = await brandStaffAmong(
    tx,
    named.map((entry) => entry.id),
  );
  const stranger = named.find((entry) => !members.has(entry.id));
  if (stranger !== undefined) {
    throw new BadRequestException(`${stranger.key}: That person is not staff of this brand`);
  }
};

/**
 * `input` validated against the brand's definitions for `target`.
 *
 * Returns the parsed object — coerced values, `null` kept as "clear this" —
 * which {@link mergeCustomValues} then applies to what is stored. An input of
 * `undefined` means the request said nothing about custom fields, and answers
 * `undefined` in turn, so a caller can tell "no change" from "change to
 * nothing".
 */
export const parseCustomValues = async (
  tx: DbTransaction,
  target: CustomFieldTarget,
  input: Record<string, unknown> | undefined,
  { partial, asAgent = false }: ParseCustomOptions,
): Promise<Record<string, unknown> | undefined> => {
  const stored = await readFieldRules(tx, target);
  const rules = asAgent
    ? stored.map((rule) => (rule.agentVisible ? rule : { ...rule, required: false }))
    : stored;

  // A create has to be checked even when the request said nothing, because a
  // required field that is merely absent is still missing.
  if (input === undefined && (partial || rules.every((rule) => !rule.required))) {
    return undefined;
  }

  const result = customValuesSchema(rules, { partial }).safeParse(input ?? {});
  if (!result.success) {
    throw new BadRequestException(describe(result.error));
  }

  await assertPeopleInBrand(tx, rules, result.data);

  return result.data;
};

const CUSTOM_VALUE_TABLES = { ticket: tickets, contact: contacts, account: accounts } as const;

/**
 * The stored `custom` object a patch is about to be merged into, read with the
 * row locked. The merge writes the whole object back, so an unlocked read would
 * undo whatever another writer committed in between, an option rename above all
 * (M23-04). No lock on the definitions is taken, so a rename, which holds them
 * and then wants rows, cannot deadlock with this.
 */
export const lockCustomValues = async (
  tx: DbTransaction,
  target: CustomFieldTarget,
  rowId: string,
): Promise<Record<string, unknown>> => {
  const table = CUSTOM_VALUE_TABLES[target];
  const [row] = await tx
    .select({ custom: table.custom })
    .from(table)
    .where(eq(table.id, rowId))
    .for('no key update');
  if (row === undefined) {
    throw new NotFoundException(`No such ${target}`);
  }

  return row.custom;
};

export { mergeCustomValues };
