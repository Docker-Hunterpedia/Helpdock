import {
  accounts,
  brands,
  type CustomFieldDefRow,
  contacts,
  customFieldDefs,
  type DbTransaction,
  type NewCustomFieldDef,
  tickets,
  userBrandRoles,
  users,
} from '@helpdock/db';
import {
  type CustomerIdLabel,
  type CustomFieldOptionRename,
  type CustomFieldTarget,
  parseBrandSettings,
  publicNameOf,
} from '@helpdock/schemas';
import { and, asc, eq, inArray, ne, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

/**
 * Every statement the custom field endpoints make.
 *
 * Two halves. The definitions are ordinary rows in `custom_field_defs`. The
 * *values* are entries in a `custom jsonb` column on three other tables, so
 * counting how much depends on a definition — and clearing an option somebody
 * decided to remove anyway — is jsonb work, and it is all here rather than
 * spread through the service.
 *
 * Nothing filters by brand: the request's transaction carries `app.brand_ids`
 * and the policies apply it. `tickets` is additionally department-scoped, so a
 * usage count over tickets is "tickets you can see", which for the Admin who
 * usually holds `ticketing:manage` is every ticket in the brand and for a
 * restricted Team Leader is the ones they lead. That is the honest answer;
 * reaching past the department policy to count rows the reader may not know
 * exist would not be.
 */

/** The table and the jsonb column each target keeps its values in. */
const VALUE_COLUMN: Readonly<Record<CustomFieldTarget, { table: PgTable; column: PgColumn }>> = {
  ticket: { table: tickets, column: tickets.custom },
  contact: { table: contacts, column: contacts.custom },
  account: { table: accounts, column: accounts.custom },
};

export interface FieldUsage {
  /** Rows of the target that carry any value for this key. */
  readonly rows: number;
  /** Rows per option, for the choice types. Options nobody uses are absent. */
  readonly optionRows: Record<string, number>;
}

const countOf = async (tx: DbTransaction, table: PgTable, where: SQL): Promise<number> => {
  const rows = await tx.select({ count: sql<number>`count(*)::int` }).from(table).where(where);

  return rows[0]?.count ?? 0;
};

export class CustomFieldsRepository {
  /** The brand's staff a `person` field may name, by public name. Roles are tenant rows, so the policy is the brand filter. */
  async people(tx: DbTransaction): Promise<{ userId: string; name: string }[]> {
    const rows = await tx
      .select({ userId: users.id, fullName: users.name, publicName: users.publicName })
      .from(userBrandRoles)
      .innerJoin(users, eq(users.id, userBrandRoles.userId))
      .where(inArray(users.status, ['active', 'invited']))
      .orderBy(asc(users.name), asc(users.id));

    return rows.map((row) => ({
      userId: row.userId,
      name: publicNameOf({ fullName: row.fullName, publicName: row.publicName }),
    }));
  }

  async list(
    tx: DbTransaction,
    target?: CustomFieldTarget | undefined,
  ): Promise<CustomFieldDefRow[]> {
    const rows = await tx
      .select()
      .from(customFieldDefs)
      .where(target === undefined ? undefined : eq(customFieldDefs.target, target))
      .orderBy(
        asc(customFieldDefs.target),
        asc(customFieldDefs.sortOrder),
        asc(customFieldDefs.key),
      );

    return rows;
  }

  /** Undefined when the id is not this brand's, which the policy decides. */
  async find(tx: DbTransaction, fieldId: string): Promise<CustomFieldDefRow | undefined> {
    const rows = await tx
      .select()
      .from(customFieldDefs)
      .where(eq(customFieldDefs.id, fieldId))
      .limit(1);

    return rows[0];
  }

  /**
   * Locks every field definition of the brand until the transaction ends
   * (M14-16). Pinning and hiding read a field, check a rule about it and then
   * write, so two requests that interleave could each pass the check and leave
   * a hidden field pinned, or two fields pinned. A brand has at most a few
   * hundred rows here and edits them rarely, so one lock per brand is the
   * simplest thing that is right. Ordered by id so two lockers cannot deadlock.
   */
  async lockFields(tx: DbTransaction): Promise<void> {
    await tx
      .select({ id: customFieldDefs.id })
      .from(customFieldDefs)
      .orderBy(asc(customFieldDefs.id))
      .for('update');
  }

  async keyTaken(tx: DbTransaction, target: CustomFieldTarget, key: string): Promise<boolean> {
    const rows = await tx
      .select({ id: customFieldDefs.id })
      .from(customFieldDefs)
      .where(and(eq(customFieldDefs.target, target), eq(customFieldDefs.key, key)))
      .limit(1);

    return rows.length > 0;
  }

  async nextSortOrder(tx: DbTransaction, target: CustomFieldTarget): Promise<number> {
    const rows = await tx
      .select({ next: sql<number>`coalesce(max(${customFieldDefs.sortOrder}), -1) + 1` })
      .from(customFieldDefs)
      .where(eq(customFieldDefs.target, target));

    return rows[0]?.next ?? 0;
  }

  async create(tx: DbTransaction, values: NewCustomFieldDef): Promise<CustomFieldDefRow> {
    const rows = await tx.insert(customFieldDefs).values(values).returning();

    const row = rows[0];
    /* c8 ignore next 3 -- an insert refused by a policy raises; it never returns nothing. */
    if (row === undefined) {
      throw new Error('The custom field insert returned no row');
    }

    return row;
  }

  async update(
    tx: DbTransaction,
    fieldId: string,
    values: Partial<NewCustomFieldDef>,
  ): Promise<CustomFieldDefRow | undefined> {
    const rows = await tx
      .update(customFieldDefs)
      .set(values)
      .where(eq(customFieldDefs.id, fieldId))
      .returning();

    return rows[0];
  }

  /**
   * Unpins every other field of the brand and returns their keys (M14-16). The
   * partial unique index allows one pinned field, so the previous one has to
   * go before the new one is written.
   */
  async unpinOthers(tx: DbTransaction, fieldId: string): Promise<string[]> {
    const rows = await tx
      .update(customFieldDefs)
      .set({ pinned: false })
      .where(and(eq(customFieldDefs.pinned, true), ne(customFieldDefs.id, fieldId)))
      .returning({ key: customFieldDefs.key });

    return rows.map((row) => row.key);
  }

  /**
   * Deletes the definition and leaves the stored values alone.
   *
   * Rewriting every ticket, contact and account of the brand to strip one key
   * is a migration, run inside a request, for a change somebody may undo in a
   * minute. Reads filter by the definitions instead (`visibleCustomValues`), so
   * an orphaned key is invisible everywhere and a definition re-created with
   * the same key brings its values back.
   */
  async delete(tx: DbTransaction, fieldId: string): Promise<void> {
    await tx.delete(customFieldDefs).where(eq(customFieldDefs.id, fieldId));
  }

  async reorder(tx: DbTransaction, fieldIds: readonly string[]): Promise<void> {
    for (const [position, fieldId] of fieldIds.entries()) {
      await tx
        .update(customFieldDefs)
        .set({ sortOrder: position })
        .where(eq(customFieldDefs.id, fieldId));
    }
  }

  // ------------------------------------------------------- customer id label

  /**
   * `brands` is a global table with no policy, so the id is named: the brand the
   * permission guard resolved. `forUpdate` holds the row against a second writer
   * between the read the audit row records and the write; `no key update`, so
   * rows that only reference the brand are not held up.
   */
  async customerIdLabel(
    tx: DbTransaction,
    brandId: string,
    { forUpdate = false }: { readonly forUpdate?: boolean } = {},
  ): Promise<CustomerIdLabel> {
    const query = tx
      .select({ settings: brands.settings })
      .from(brands)
      .where(eq(brands.id, brandId))
      .limit(1);
    const [row] = await (forUpdate ? query.for('no key update') : query);

    return parseBrandSettings(row?.settings).customerIdLabel;
  }

  /** Writes that one key of `brands.settings`, so no other setting can be lost. */
  async writeCustomerIdLabel(
    tx: DbTransaction,
    brandId: string,
    label: CustomerIdLabel,
  ): Promise<void> {
    await tx
      .update(brands)
      .set({
        settings: sql`jsonb_set(${brands.settings}, '{customerIdLabel}', ${JSON.stringify(label)}::jsonb)`,
      })
      .where(eq(brands.id, brandId));
  }

  // ------------------------------------------------------------------ values

  /**
   * How many rows carry a value for this definition, and how many carry each of
   * its options.
   *
   * `jsonb_exists(custom, key)` rather than the `?` operator it is the function
   * form of: `?` is also the placeholder several drivers use, and a query that
   * reads correctly in every layer is worth one extra word.
   */
  async usage(tx: DbTransaction, def: CustomFieldDefRow): Promise<FieldUsage> {
    const { table, column } = VALUE_COLUMN[def.target];

    const rows = await countOf(tx, table, sql`jsonb_exists(${column}, ${def.key})`);
    if (def.options.length === 0) {
      return { rows, optionRows: {} };
    }

    // One grouped read for every option at once: a field may hold 500 of them.
    // A multi-select is unnested, and the `CASE` keeps a stored value of another
    // shape from raising.
    const counted = await tx.execute<{ option: string; count: number }>(
      def.type === 'multi_select'
        ? sql`SELECT element AS option, count(*)::int AS count
              FROM ${table}
              CROSS JOIN LATERAL jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(${column} -> ${def.key}::text) = 'array'
                THEN ${column} -> ${def.key}::text ELSE '[]'::jsonb END
              ) AS element
              WHERE jsonb_exists(${column}, ${def.key})
              GROUP BY element`
        : sql`SELECT ${column} ->> ${def.key}::text AS option, count(*)::int AS count
              FROM ${table}
              WHERE jsonb_exists(${column}, ${def.key})
              GROUP BY 1`,
    );
    // Keyed by an *option*, which is any non-empty string a brand typed — so the
    // object is built from entries, and a choice named `__proto__` is a count
    // rather than a prototype.
    const options = new Set(def.options);

    return {
      rows,
      optionRows: Object.fromEntries(
        counted.filter((row) => options.has(row.option)).map((row) => [row.option, row.count]),
      ),
    };
  }

  /**
   * Rewrites every stored value that carries a renamed option, all renames in
   * one statement so their order cannot matter. Bound by the same policies as
   * {@link clearOption}, which is why the service first asks that the actor
   * reaches every department.
   */
  async renameOptions(
    tx: DbTransaction,
    def: CustomFieldDefRow,
    renames: readonly CustomFieldOptionRename[],
  ): Promise<void> {
    const { table, column } = VALUE_COLUMN[def.target];
    const map = sql`${JSON.stringify(Object.fromEntries(renames.map(({ from, to }) => [from, to])))}::jsonb`;
    const key = sql`${def.key}::text`;

    if (def.type === 'select') {
      await tx.execute(
        sql`UPDATE ${table}
            SET ${CUSTOM} = jsonb_set(${column}, array[${key}], ${map} -> (${column} ->> ${key}))
            WHERE jsonb_exists(${map}, ${column} ->> ${key})`,
      );
      return;
    }

    await tx.execute(
      sql`UPDATE ${table} SET ${CUSTOM} = jsonb_set(${column}, array[${key}], (
            SELECT jsonb_agg(coalesce(${map} -> (element #>> '{}'), element) ORDER BY position)
            FROM jsonb_array_elements(${column} -> ${key}) WITH ORDINALITY AS entries(element, position)
          ))
          WHERE CASE WHEN jsonb_typeof(${column} -> ${key}) = 'array'
            THEN jsonb_exists_any(${column} -> ${key}, array(SELECT jsonb_object_keys(${map})))
            ELSE false END`,
    );
  }

  /**
   * Takes one option off every row that carries it.
   *
   * A `select` loses the whole key, because "one of these three" with the
   * chosen one gone has no answer left. A `multi_select` keeps its other
   * choices and loses only that element — and then loses the key too if that
   * was the last one, so "unset" keeps to one representation
   * (`mergeCustomValues` says why two would be worse).
   *
   * The update is bound by the same policies as every other statement here, so
   * it reaches exactly the rows the actor could have written by hand.
   */
  async clearOption(tx: DbTransaction, def: CustomFieldDefRow, option: string): Promise<void> {
    const { table, column } = VALUE_COLUMN[def.target];

    if (def.type === 'select') {
      await tx.execute(
        sql`UPDATE ${table} SET ${CUSTOM} = ${column} - ${def.key}
            WHERE ${optionPredicate(def, column, option)}`,
      );
      return;
    }

    await tx.execute(
      sql`UPDATE ${table} SET ${CUSTOM} = jsonb_set(${column}, array[${def.key}], (
            SELECT coalesce(jsonb_agg(element), '[]'::jsonb)
            FROM jsonb_array_elements(${column} -> ${def.key}) AS element
            WHERE element <> to_jsonb(${option}::text)
          ))
          WHERE ${optionPredicate(def, column, option)}`,
    );

    await tx.execute(
      sql`UPDATE ${table} SET ${CUSTOM} = ${column} - ${def.key}
          WHERE ${column} -> ${def.key} = '[]'::jsonb`,
    );
  }
}

/**
 * The column being assigned to, unqualified: a `SET` clause names a column and
 * not `"table"."column"`, which is what interpolating the Drizzle column would
 * write. All three targets call it `custom`, which is why one identifier serves.
 */
const CUSTOM = sql.identifier('custom');

/** Which rows carry this option, for the two choice types. */
const optionPredicate = (
  def: Pick<CustomFieldDefRow, 'key' | 'type'>,
  column: PgColumn,
  option: string,
): SQL =>
  def.type === 'select'
    ? sql`${column} ->> ${def.key} = ${option}`
    : sql`jsonb_exists(${column} -> ${def.key}, ${option})`;
