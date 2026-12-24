import { brands } from '@helpdock/db';
import { type SQL, sql } from 'drizzle-orm';

/**
 * The value to write when a whole `brands.settings` object replaces the stored
 * one. `customerIdLabel` belongs to its own route (M23-02), so it is always
 * taken from the row being updated. Inside the `UPDATE` that reference is the
 * latest committed row, also when the statement waited for another writer, so a
 * screen holding an older object cannot undo a label saved meanwhile.
 *
 * `keepPortal` does the same for `portal`, for a request that left it out.
 */
export const brandSettingsValue = (
  settings: object,
  { keepPortal = false }: { readonly keepPortal?: boolean } = {},
): SQL => {
  const { customerIdLabel: _ignored, ...written } = settings as Record<string, unknown>;
  const kept = (key: 'customerIdLabel' | 'portal'): SQL =>
    sql` || jsonb_strip_nulls(jsonb_build_object(${key}::text, ${brands.settings} -> ${key}::text))`;

  return sql`${JSON.stringify(written)}::jsonb${kept('customerIdLabel')}${
    keepPortal ? kept('portal') : sql``
  }`;
};
