import {
  type CustomFieldDefRow,
  type DbTransaction,
  SESSION_SETTINGS,
  ticketTemplates,
  userBrandRoles,
  views,
  workflowRules,
} from '@helpdock/db';
import {
  type CustomFieldOptionRename,
  foldRuleText,
  type RuleCondition,
  ruleActionSchema,
  ruleConditionsSchema,
} from '@helpdock/schemas';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

/**
 * Everything outside the `custom` columns that stores a ticket option's *text*
 * (M23-04): workflow rule conditions and "set field" actions, ticket template
 * defaults and saved views' field filters. A rename rewrites them in the same
 * transaction, or a rule would go on never matching without anybody knowing.
 * Contact and account options are stored in their `custom` columns alone.
 *
 * Widget and web form settings name fields by key, macros and SLA policies name
 * no fields, and history (ticket activity, rule runs, bulk edits) keeps what was
 * true when it was written.
 */

export interface Rename {
  readonly key: string;
  readonly renames: readonly CustomFieldOptionRename[];
  /** The options before the change, to tell whether a rule's text means only one. */
  readonly oldOptions: readonly string[];
}

/** The new text of exactly this value, for places that store an option as it is. */
const renamed = ({ renames }: Rename, value: unknown): string | undefined =>
  renames.find((rename) => rename.from === value)?.to;

/**
 * The new text for a rule condition's value, or `undefined` to leave it. Rules
 * compare text ignoring case and may ask only for a part of it, so the value is
 * rewritten only when it is the renamed option and no other option would answer
 * the same condition; anything else is a text the brand wrote for its own reason.
 */
const renamedRuleValue = (
  rename: Rename,
  operator: RuleCondition['operator'],
  value: string,
): string | undefined => {
  const needle = foldRuleText(value);
  const contains = operator === 'contains' || operator === 'not_contains';
  const meant = rename.oldOptions.filter((option) =>
    contains ? foldRuleText(option).includes(needle) : foldRuleText(option) === needle,
  );
  const [only] = meant;

  return meant.length === 1 && only !== undefined && foldRuleText(only) === needle
    ? renamed(rename, only)
    : undefined;
};

/** The rewritten conditions, or `undefined` when nothing in them changes. */
export const renameInConditions = (stored: unknown, rename: Rename): unknown => {
  const parsed = ruleConditionsSchema.safeParse(stored);
  if (!parsed.success) {
    return undefined;
  }

  let changed = false;
  const groups = parsed.data.groups.map((group) => ({
    ...group,
    conditions: group.conditions.map((condition) => {
      if (condition.field !== 'custom_field' || condition.key !== rename.key) {
        return condition;
      }
      const values = condition.values.map((value) => {
        const to = renamedRuleValue(rename, condition.operator, value);
        changed ||= to !== undefined;

        return to ?? value;
      });

      return { ...condition, values };
    }),
  }));

  return changed ? { ...parsed.data, groups } : undefined;
};

/** The rewritten actions, or `undefined` when nothing in them changes. */
export const renameInActions = (stored: unknown, rename: Rename): unknown[] | undefined => {
  if (!Array.isArray(stored)) {
    return undefined;
  }

  let changed = false;
  const actions = stored.map((action: unknown) => {
    const parsed = ruleActionSchema.safeParse(action);
    if (!parsed.success || parsed.data.type !== 'set_field' || parsed.data.key !== rename.key) {
      return action;
    }
    const to = renamed(rename, parsed.data.value);
    changed ||= to !== undefined;

    return to === undefined ? action : { ...parsed.data, value: to };
  });

  return changed ? actions : undefined;
};

/** The rewritten template defaults, or `undefined` when nothing in them changes. */
export const renameInDefaults = (
  defaults: Record<string, unknown>,
  rename: Rename,
): Record<string, unknown> | undefined => {
  if (!Object.hasOwn(defaults, rename.key)) {
    return undefined;
  }
  const value = defaults[rename.key];
  const next = Array.isArray(value)
    ? value.map((element: unknown) => renamed(rename, element) ?? element)
    : (renamed(rename, value) ?? value);

  return JSON.stringify(next) === JSON.stringify(value)
    ? undefined
    : { ...defaults, [rename.key]: next };
};

const viewFiltersSchema = z.looseObject({
  fieldFilter: z.array(z.looseObject({ key: z.string(), values: z.unknown().optional() })),
});

/** The rewritten view filters, or `undefined` when nothing in them changes. */
export const renameInViewFilters = (
  filters: unknown,
  rename: Rename,
): Record<string, unknown> | undefined => {
  const parsed = viewFiltersSchema.safeParse(filters);
  if (!parsed.success) {
    return undefined;
  }

  let changed = false;
  const fieldFilter = parsed.data.fieldFilter.map((filter) => {
    if (filter.key !== rename.key || !Array.isArray(filter.values)) {
      return filter;
    }
    const values = filter.values.map((value: unknown) => {
      const to = renamed(rename, value);
      changed ||= to !== undefined;

      return to ?? value;
    });

    return { ...filter, values };
  });

  return changed ? { ...parsed.data, fieldFilter } : undefined;
};

export interface RewrittenReferences {
  readonly ruleIds: string[];
  readonly templateIds: string[];
  /** Shared and personal views together; a personal view is not named. */
  readonly viewCount: number;
}

const rewriteRules = async (tx: DbTransaction, rename: Rename): Promise<string[]> => {
  const rows = await tx
    .select({
      id: workflowRules.id,
      conditions: workflowRules.conditions,
      actions: workflowRules.actions,
    })
    .from(workflowRules)
    .for('update');
  const changed: string[] = [];
  for (const row of rows) {
    const conditions = renameInConditions(row.conditions, rename) as
      | Record<string, unknown>
      | undefined;
    const actions = renameInActions(row.actions, rename) as Record<string, unknown>[] | undefined;
    if (conditions === undefined && actions === undefined) {
      continue;
    }
    await tx
      .update(workflowRules)
      .set({
        ...(conditions === undefined ? {} : { conditions }),
        ...(actions === undefined ? {} : { actions }),
      })
      .where(eq(workflowRules.id, row.id));
    changed.push(row.id);
  }

  return changed;
};

const rewriteTemplates = async (tx: DbTransaction, rename: Rename): Promise<string[]> => {
  const rows = await tx
    .select({ id: ticketTemplates.id, customDefaults: ticketTemplates.customDefaults })
    .from(ticketTemplates)
    .for('update');
  const changed: string[] = [];
  for (const row of rows) {
    const customDefaults = renameInDefaults(row.customDefaults, rename);
    if (customDefaults === undefined) {
      continue;
    }
    await tx.update(ticketTemplates).set({ customDefaults }).where(eq(ticketTemplates.id, row.id));
    changed.push(row.id);
  }

  return changed;
};

/** The views of one owner (`null`: the shared ones) that filter on a field. */
const rewriteViewsOf = async (
  tx: DbTransaction,
  ownerId: string | null,
  rename: Rename,
): Promise<number> => {
  const rows = await tx
    .select({ id: views.id, filters: views.filters })
    .from(views)
    .where(
      and(
        ownerId === null ? isNull(views.ownerId) : eq(views.ownerId, ownerId),
        sql`jsonb_exists(${views.filters}, 'fieldFilter')`,
      ),
    )
    .for('update');
  let changed = 0;
  for (const row of rows) {
    const filters = renameInViewFilters(row.filters, rename);
    if (filters === undefined) {
      continue;
    }
    await tx.update(views).set({ filters }).where(eq(views.id, row.id));
    changed += 1;
  }

  return changed;
};

const actAs = async (tx: DbTransaction, principalId: string): Promise<void> => {
  await tx.execute(sql`SELECT set_config(${SESSION_SETTINGS.principalId}, ${principalId}, true)`);
};

/**
 * A personal view is hidden from everybody but its owner by the
 * `views_owner_only` policy, so each staff member's are rewritten with the
 * transaction naming them, and the actor is named again afterwards. The brand
 * and the principal type stay the request's, so this reaches no other tenant.
 */
const rewriteViews = async (
  tx: DbTransaction,
  { brandId, actorId }: { readonly brandId: string; readonly actorId: string },
  rename: Rename,
): Promise<number> => {
  let changed = await rewriteViewsOf(tx, null, rename);
  const staff = await tx
    .select({ userId: userBrandRoles.userId })
    .from(userBrandRoles)
    .where(eq(userBrandRoles.brandId, brandId));
  for (const { userId } of staff) {
    await actAs(tx, userId);
    changed += await rewriteViewsOf(tx, userId, rename);
  }
  await actAs(tx, actorId);

  return changed;
};

/** Rewrites every reference to the renamed options of one field. */
export const renameOptionReferences = async (
  tx: DbTransaction,
  scope: { readonly brandId: string; readonly actorId: string },
  def: CustomFieldDefRow,
  renames: readonly CustomFieldOptionRename[],
): Promise<RewrittenReferences | undefined> => {
  // Rules, templates and view filters name ticket fields only.
  if (def.target !== 'ticket') {
    return undefined;
  }
  const rename: Rename = { key: def.key, renames, oldOptions: def.options };

  return {
    ruleIds: await rewriteRules(tx, rename),
    templateIds: await rewriteTemplates(tx, rename),
    viewCount: await rewriteViews(tx, scope, rename),
  };
};
