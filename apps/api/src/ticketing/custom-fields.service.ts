import type { CustomFieldDefRow, DbTransaction } from '@helpdock/db';
import type {
  CustomerIdLabel,
  CustomerIdLabelUpdateRequest,
  CustomFieldCreateRequest,
  CustomFieldDef,
  CustomFieldDefList,
  CustomFieldOptionRename,
  CustomFieldPeople,
  CustomFieldReorderRequest,
  CustomFieldTarget,
  CustomFieldType,
  CustomFieldUpdateRequest,
  CustomFieldUsage,
} from '@helpdock/schemas';
import {
  isChoiceField,
  optionCodeOf,
  optionCodesProblem,
  requiredToCloseProblem,
} from '@helpdock/schemas';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TicketingFailure } from '../brands/ticketing-failure.js';
import { enabledFor, mergeTranslations, withTranslations } from '../brands/translations.js';
import { isUniqueViolation } from '../http/unique-violation.js';
import { writeTicketingAudit } from './audit.js';
import type { CustomFieldsRepository, FieldUsage } from './custom-fields.repository.js';
import { renameOptionReferences } from './option-renames.js';
import type { TicketingActor, TicketingContext } from './ticketing-context.js';

/**
 * The definitions behind every `custom jsonb` value (M1-06), the Custom fields
 * tab of the Ticketing settings screen.
 *
 * Three rules are what make this more than CRUD, and all three exist because
 * the values are already written by the time somebody edits a definition.
 *
 * **A key never moves.** It is absent from the update request rather than
 * refused in a branch, because it is written into every stored value, every
 * template default and — from M3 — every rule condition. Renaming it would
 * orphan all of them silently. The label is what a person reads and may be
 * corrected at any time.
 *
 * **A type never moves once a value exists.** "Yes" is not a number and
 * "2026-01-02" is not one of three options; changing the type under stored
 * values would leave rows that no longer validate and that nobody can save
 * again. The refusal carries a count, so the screen can say how many.
 *
 * **An option in use is not removed by accident.** The api refuses and answers
 * with how many rows carry it; the editor asks; the same request with `force`
 * removes the option *and* clears it from those rows, so nothing is left
 * pointing at a choice that no longer exists. A **rename** says which new text
 * an option became, and every stored copy of the old one follows it (M23-04).
 */
export class CustomFieldsService {
  readonly #repository: CustomFieldsRepository;

  constructor(repository: CustomFieldsRepository) {
    this.#repository = repository;
  }

  /**
   * Readable by anybody who may read a ticket: the details panel draws the
   * fields, and a second endpoint for the same rows would be a second answer to
   * what a brand's fields are. `agentVisible` is a display rule the screen
   * applies and never a security boundary — the value sits in the same jsonb
   * column either way.
   */
  async list(
    tx: DbTransaction,
    brandId: string,
    target?: CustomFieldTarget,
  ): Promise<CustomFieldDefList> {
    const rows = await this.#repository.list(tx, target);

    return {
      fields: rows.map(toDef),
      customerIdLabel: await this.#repository.customerIdLabel(tx, brandId),
    };
  }

  /** M23-02: the brand's own name for "Customer id", both languages at once. */
  async setCustomerIdLabel(
    context: TicketingContext,
    request: CustomerIdLabelUpdateRequest,
  ): Promise<CustomerIdLabel> {
    const before = await this.#repository.customerIdLabel(context.tx, context.brandId, {
      forUpdate: true,
    });
    const after: CustomerIdLabel = { en: request.en, ar: request.ar };
    const changed = (['en', 'ar'] as const).filter((locale) => before[locale] !== after[locale]);
    if (changed.length === 0) {
      return before;
    }

    await this.#repository.writeCustomerIdLabel(context.tx, context.brandId, after);
    await writeTicketingAudit(context.tx, {
      brandId: context.brandId,
      actorId: context.actor.userId,
      action: 'brand.customer_id_label.updated',
      targetType: 'brand',
      targetId: context.brandId,
      meta: {
        before: Object.fromEntries(changed.map((locale) => [locale, before[locale]])),
        after: Object.fromEntries(changed.map((locale) => [locale, after[locale]])),
      },
    });

    return after;
  }

  /** Who a `person` field can name: readable by anybody who reads the field itself. */
  async people(tx: DbTransaction): Promise<CustomFieldPeople> {
    return { people: await this.#repository.people(tx) };
  }

  async usage(tx: DbTransaction, fieldId: string): Promise<CustomFieldUsage> {
    const def = await this.#require(tx, fieldId);
    const usage = await this.#repository.usage(tx, def);

    return { fieldId, rows: usage.rows, optionRows: usage.optionRows };
  }

  async create(
    context: TicketingContext,
    request: CustomFieldCreateRequest,
  ): Promise<CustomFieldDef> {
    if (request.pinned) {
      await this.#repository.lockFields(context.tx);
    }
    if (await this.#repository.keyTaken(context.tx, request.target, request.key)) {
      throw new TicketingFailure('name-taken');
    }

    if (request.pinned) {
      assertPinnableShape(request.target, request.type, request.agentVisible);
    }

    const created = await this.#repository.create(context.tx, {
      brandId: context.brandId,
      target: request.target,
      key: request.key,
      label: request.label,
      labelAr: request.labelAr ?? null,
      translations: mergeTranslations(
        {},
        request.translations,
        await enabledFor(context.tx, context.brandId, request),
      ),
      type: request.type,
      options: [...request.options],
      optionCodes: request.optionCodes,
      required: request.required,
      requiredToClose: request.requiredToClose,
      agentVisible: request.agentVisible,
      pinned: false,
      sortOrder: await this.#repository.nextSortOrder(context.tx, request.target),
    });
    // Created unpinned, then pinned, so the previous pinned field is let go
    // before the unique index could object.
    const unpinned = request.pinned ? await this.#pin(context.tx, created.id) : [];

    await writeTicketingAudit(context.tx, {
      brandId: context.brandId,
      actorId: context.actor.userId,
      action: 'custom_field.created',
      targetType: 'custom_field',
      targetId: created.id,
      meta: {
        target: created.target,
        key: created.key,
        type: created.type,
        ...(request.pinned ? { pinned: true } : {}),
        ...(unpinned.length === 0 ? {} : { unpinned }),
      },
    });

    return toDef(await this.#require(context.tx, created.id));
  }

  async update(
    context: TicketingContext,
    fieldId: string,
    request: CustomFieldUpdateRequest,
  ): Promise<CustomFieldDef> {
    // Before the checks, so a concurrent "pin" and "hide from Agents" are
    // judged one after the other against the row the first one left.
    await this.#repository.lockFields(context.tx);
    const def = await this.#require(context.tx, fieldId);
    const usage = await this.#repository.usage(context.tx, def);
    const movesType = request.type !== undefined && request.type !== def.type;
    const renames = request.renamedOptions ?? [];

    // A count is only ever of rows the actor can see (`custom-fields.repository.ts`),
    // and `tickets` is department-scoped. So an actor who does not reach every
    // department may not make a change that rewrites stored values: they would
    // be deciding on a number that leaves out the tickets they cannot read, and
    // the rows left behind would fail validation the next time anybody saved
    // them. An Admin always reaches every department, and so does an
    // unrestricted Team Leader.
    const rewrites = movesType || request.force || renames.length > 0;
    if (rewrites && !seesEveryDepartment(context.actor)) {
      throw new TicketingFailure('out-of-scope');
    }

    if (movesType && usage.rows > 0) {
      throw new TicketingFailure('field-in-use');
    }

    const pins = this.#assertPinnable(def, request);
    const options = request.options === undefined ? undefined : [...request.options];
    // The request may name options without naming a type, so the schema cannot
    // check the pair on its own: only the stored row knows what the type is.
    assertOptionsMatchType(request.type ?? def.type, options ?? def.options);
    assertDistinctOptions(options ?? []);
    assertRenamesFit(def, movesType, renames);
    const optionCodes = nextOptionCodes(def, request, renames);
    // Likewise the close gate: visibility and the flag may arrive in separate requests.
    const problem = requiredToCloseProblem({
      target: def.target,
      requiredToClose: request.requiredToClose ?? def.requiredToClose,
      agentVisible: request.agentVisible ?? def.agentVisible,
    });
    if (problem !== null) {
      throw new BadRequestException(problem.message);
    }

    if (options !== undefined) {
      await this.#applyOptionRemovals(context, def, options, renames, usage, request.force);
    }
    const translations =
      request.translations === undefined
        ? undefined
        : mergeTranslations(
            def.translations,
            request.translations,
            await enabledFor(context.tx, context.brandId, request),
          );
    const references =
      renames.length === 0 ? undefined : await this.#renameEverywhere(context, def, renames);

    // The unique index allows one pinned field, so the old one is let go first.
    const unpinned = pins ? await this.#repository.unpinOthers(context.tx, fieldId) : [];

    await this.#writingPin(() =>
      this.#repository.update(context.tx, fieldId, {
        ...(request.label === undefined ? {} : { label: request.label }),
        ...(request.labelAr === undefined ? {} : { labelAr: request.labelAr }),
        ...(translations === undefined ? {} : { translations }),
        ...(request.type === undefined ? {} : { type: request.type }),
        ...(options === undefined ? {} : { options }),
        ...(optionCodes === undefined ? {} : { optionCodes }),
        ...(request.required === undefined ? {} : { required: request.required }),
        ...(request.requiredToClose === undefined
          ? {}
          : { requiredToClose: request.requiredToClose }),
        ...(request.agentVisible === undefined ? {} : { agentVisible: request.agentVisible }),
        ...(request.pinned === undefined ? {} : { pinned: request.pinned }),
      }),
    );

    await writeTicketingAudit(context.tx, {
      brandId: context.brandId,
      actorId: context.actor.userId,
      action: 'custom_field.updated',
      targetType: 'custom_field',
      targetId: fieldId,
      meta: {
        key: def.key,
        ...(request.label === undefined ? {} : { label: request.label, wasLabelled: def.label }),
        ...(request.labelAr === undefined ? {} : { labelAr: request.labelAr }),
        ...(translations === undefined ? {} : { translations, hadTranslations: def.translations }),
        ...(request.type === undefined ? {} : { type: request.type, wasTyped: def.type }),
        ...(options === undefined ? {} : { options, wasOptioned: def.options }),
        ...(renames.length === 0 ? {} : { renamedOptions: renames }),
        ...(references === undefined ? {} : { rewritten: references }),
        ...(optionCodes === undefined || sameCodes(optionCodes, def.optionCodes)
          ? {}
          : { optionCodes, wasCoded: def.optionCodes }),
        ...(request.required === undefined ? {} : { required: request.required }),
        ...(request.requiredToClose === undefined
          ? {}
          : { requiredToClose: request.requiredToClose }),
        ...(request.agentVisible === undefined ? {} : { agentVisible: request.agentVisible }),
        ...(request.pinned === undefined || request.pinned === def.pinned
          ? {}
          : { pinned: request.pinned }),
        ...(unpinned.length === 0 ? {} : { unpinned }),
      },
    });

    return toDef(await this.#require(context.tx, fieldId));
  }

  /** The stored values first, then the rules, templates and views that quote them. */
  async #renameEverywhere(
    context: TicketingContext,
    def: CustomFieldDefRow,
    renames: readonly CustomFieldOptionRename[],
  ) {
    await this.#repository.renameOptions(context.tx, def, renames);

    return renameOptionReferences(
      context.tx,
      { brandId: context.brandId, actorId: context.actor.userId },
      def,
      renames,
    );
  }

  /** Pins a field and returns the keys of the ones that let go. */
  async #pin(tx: DbTransaction, fieldId: string): Promise<string[]> {
    const unpinned = await this.#repository.unpinOthers(tx, fieldId);
    await this.#writingPin(() => this.#repository.update(tx, fieldId, { pinned: true }));

    return unpinned;
  }

  /**
   * The row lock keeps two pins apart; the unique index is the backstop for a
   * write path that does not take it, and its refusal is a 409 the person can
   * retry rather than a 500.
   */
  async #writingPin<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      throw isUniqueViolation(error) ? new TicketingFailure('pin-conflict') : error;
    }
  }

  /**
   * The pin rule (M14-16): the chip shows on every row and in every ticket
   * header, so the field has to be a ticket select that Agents may see, and a
   * change to a pinned field that would break that is refused rather than
   * leaving a chip nobody can explain. Returns `true` when the request pins a
   * field that was not pinned, which is when the previous one is let go.
   */
  #assertPinnable(def: CustomFieldDefRow, request: CustomFieldUpdateRequest): boolean {
    const pinned = request.pinned ?? def.pinned;
    if (!pinned) {
      return false;
    }

    assertPinnableShape(
      def.target,
      request.type ?? def.type,
      request.agentVisible ?? def.agentVisible,
    );

    return request.pinned === true && !def.pinned;
  }

  /**
   * Deletes the definition. The stored values stay where they are and become
   * invisible, which is the repository's decision and its comment explains it;
   * the count goes into the audit row so the size of what was hidden is on the
   * record.
   */
  async remove(context: TicketingContext, fieldId: string): Promise<void> {
    const def = await this.#require(context.tx, fieldId);
    const usage = await this.#repository.usage(context.tx, def);

    await this.#repository.delete(context.tx, fieldId);

    await writeTicketingAudit(context.tx, {
      brandId: context.brandId,
      actorId: context.actor.userId,
      action: 'custom_field.deleted',
      targetType: 'custom_field',
      targetId: fieldId,
      meta: { target: def.target, key: def.key, hiddenOn: usage.rows },
    });
  }

  /** The whole list of one target in its new order, as tags and departments are. */
  async reorder(
    context: TicketingContext,
    request: CustomFieldReorderRequest,
  ): Promise<CustomFieldDefList> {
    const known = new Set(
      (await this.#repository.list(context.tx, request.target)).map((row) => row.id),
    );
    const unique = new Set(request.fieldIds);

    if (unique.size !== request.fieldIds.length) {
      throw new BadRequestException('The order names a field twice');
    }
    if (unique.size !== known.size || request.fieldIds.some((id) => !known.has(id))) {
      throw new BadRequestException('The order must name every field of this target exactly once');
    }

    await this.#repository.reorder(context.tx, request.fieldIds);

    await writeTicketingAudit(context.tx, {
      brandId: context.brandId,
      actorId: context.actor.userId,
      action: 'custom_field.reordered',
      targetType: 'brand',
      targetId: context.brandId,
      meta: { target: request.target, order: request.fieldIds },
    });

    return this.list(context.tx, context.brandId, request.target);
  }

  // ------------------------------------------------------------------

  /**
   * Refuses, or clears, every option the request drops that rows still carry.
   *
   * The refusal is one code for all of them rather than one per option: the
   * editor's question is "these are still in use, remove them anyway?", and a
   * dialog per option would be the same question asked four times.
   */
  async #applyOptionRemovals(
    context: TicketingContext,
    def: CustomFieldDefRow,
    options: readonly string[],
    renames: readonly CustomFieldOptionRename[],
    usage: FieldUsage,
    force: boolean,
  ): Promise<void> {
    if (!isChoiceField(def.type)) {
      return;
    }

    // A renamed option is not a removed one.
    const kept = new Set([...options, ...renames.map((rename) => rename.from)]);
    const removed = def.options.filter((option) => !kept.has(option));
    if (removed.length === 0) {
      return;
    }

    const inUse = removed.filter((option) => (usage.optionRows[option] ?? 0) > 0);

    if (inUse.length > 0 && !force) {
      throw new TicketingFailure('option-in-use');
    }

    for (const option of inUse) {
      await this.#repository.clearOption(context.tx, def, option);
    }
  }

  async #require(tx: DbTransaction, fieldId: string): Promise<CustomFieldDefRow> {
    const def = await this.#repository.find(tx, fieldId);
    if (def === undefined) {
      throw new NotFoundException('No such custom field');
    }

    return def;
  }
}

/**
 * Whether every ticket in the brand is visible to this actor, which is what a
 * usage count has to cover before it can be acted on.
 */
const seesEveryDepartment = (actor: TicketingActor): boolean => actor.departmentIds === 'all';

/**
 * A choice type with no options accepts nothing and shows an empty menu; a
 * plain type with options carries a list nothing reads. The create request
 * refuses both, and this is the same rule for an update — which may name
 * options without naming a type, and so cannot be checked by a schema alone.
 */
const assertOptionsMatchType = (type: CustomFieldType, options: readonly string[]): void => {
  if (isChoiceField(type) && options.length === 0) {
    throw new BadRequestException('A select field needs at least one option');
  }
  if (!isChoiceField(type) && options.length > 0) {
    throw new BadRequestException('Only select fields carry options');
  }
};

/**
 * Only for options a request sends: a field stored before this rule may hold one
 * twice, and its label or visibility must stay changeable.
 */
const assertDistinctOptions = (options: readonly string[]): void => {
  if (new Set(options).size !== options.length) {
    throw new BadRequestException('Options have to be distinct');
  }
};

/** The half of the rename rules that needs the stored row; the schema has the rest. */
const assertRenamesFit = (
  def: CustomFieldDefRow,
  movesType: boolean,
  renames: readonly CustomFieldOptionRename[],
): void => {
  if (renames.length === 0) {
    return;
  }
  if (movesType || !isChoiceField(def.type)) {
    throw new BadRequestException('Only the options of a select field can be renamed');
  }

  const stored = new Set(def.options);
  if (renames.some((rename) => !stored.has(rename.from))) {
    throw new BadRequestException('A rename names an option the field does not have');
  }
  if (renames.some((rename) => stored.has(rename.to))) {
    throw new BadRequestException('An option cannot be renamed to a text that was an option');
  }
};

/**
 * The codes the field holds after this update, or `undefined` when it says
 * nothing that could move them. Sent codes replace the stored ones; otherwise
 * each option that remains keeps its own, under its new text if it was renamed.
 */
const nextOptionCodes = (
  def: CustomFieldDefRow,
  request: CustomFieldUpdateRequest,
  renames: readonly CustomFieldOptionRename[],
): Record<string, string> | undefined => {
  const options = request.options ?? def.options;
  if (request.optionCodes !== undefined) {
    const problem = optionCodesProblem(request.optionCodes, options);
    if (problem !== null) {
      throw new BadRequestException(problem);
    }

    return request.optionCodes;
  }
  if (request.options === undefined) {
    return undefined;
  }

  const formerly = new Map(renames.map((rename) => [rename.to, rename.from]));
  const renamedAway = new Set(renames.map((rename) => rename.from));

  return Object.fromEntries(
    options.flatMap((option) => {
      const was = formerly.get(option) ?? (renamedAway.has(option) ? undefined : option);
      const code = was === undefined ? undefined : optionCodeOf(def.optionCodes, was);

      return code === undefined ? [] : [[option, code]];
    }),
  );
};

/** `jsonb` does not keep key order, so two maps are compared entry by entry. */
const sameCodes = (a: Record<string, string>, b: Record<string, string>): boolean =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([option, code]) => optionCodeOf(b, option) === code);

const assertPinnableShape = (
  target: CustomFieldTarget,
  type: CustomFieldType,
  agentVisible: boolean,
): void => {
  if (target !== 'ticket' || type !== 'select' || !agentVisible) {
    throw new BadRequestException('Only a ticket select field that Agents can see can be pinned');
  }
};

const toDef = (row: CustomFieldDefRow): CustomFieldDef => ({
  id: row.id,
  target: row.target,
  key: row.key,
  label: row.label,
  labelAr: row.labelAr,
  ...withTranslations(row.translations),
  type: row.type,
  options: row.options,
  optionCodes: row.optionCodes,
  required: row.required,
  requiredToClose: row.requiredToClose,
  agentVisible: row.agentVisible,
  pinned: row.pinned,
  sortOrder: row.sortOrder,
});
