import {
  aiSettings,
  cannedResponses,
  customFieldDefs,
  type DbTransaction,
  departments,
  emailOutboundSettings,
  hcCategories,
  hcSections,
  hcSettings,
  telegramBots,
  webFormSettings,
  widgetSettings,
} from '@helpdock/db';
import { type CustomerLocale, TRANSLATION_LOCALES } from '@helpdock/i18n';
import {
  type BrandTextKind,
  customKeyOfRef,
  hcLinksSchema,
  parseAiAssistantModes,
} from '@helpdock/schemas';
import { and, asc, eq, isNull } from 'drizzle-orm';

/**
 * Every text a brand wrote for its customers, and the languages each one is
 * readable in without borrowing another's (M17-10, `Admin/Brand-Languages`).
 * A text nobody wrote is not listed, so it is never missing. A person's
 * signature and job title are theirs, not the brand's, and are not counted.
 */
export interface BrandText {
  readonly kind: BrandTextKind;
  /** The record the admin opens to write it; null for a brand-wide settings form. */
  readonly id: string | null;
  /** What tells it from the others of its kind; null where there is only one. */
  readonly name: string | null;
  readonly written: ReadonlySet<CustomerLocale>;
}

export interface MissingBrandText {
  readonly kind: BrandTextKind;
  readonly count: number;
  /** The first of them, to link to. */
  readonly id: string | null;
  readonly name: string | null;
}

/** Grouped by kind, in the order the texts were listed. */
export const missingTextsIn = (
  texts: readonly BrandText[],
  locale: CustomerLocale,
): MissingBrandText[] => {
  const groups = new Map<BrandTextKind, MissingBrandText>();
  for (const { kind, id, name, written } of texts) {
    if (written.has(locale)) {
      continue;
    }
    const group = groups.get(kind);
    groups.set(
      kind,
      group === undefined ? { kind, count: 1, id, name } : { ...group, count: group.count + 1 },
    );
  }
  return [...groups.values()];
};

type Texts = Readonly<Partial<Record<string, unknown>>>;

const filled = (value: unknown): boolean =>
  typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined;

const writtenIn = (texts: Texts): CustomerLocale[] =>
  (['en', 'ar', ...TRANSLATION_LOCALES] as const).filter((locale) => filled(texts[locale]));

/**
 * A text with its own English and Arabic, or nothing when it was never written.
 * `builtIn` marks a text whose empty English or Arabic is answered by the
 * catalog in that language, so neither is ever missing.
 */
const textOf = (
  kind: BrandTextKind,
  texts: Texts,
  {
    id = null,
    name = null,
    builtIn = false,
  }: { id?: string | null; name?: string | null; builtIn?: boolean } = {},
): BrandText[] => {
  const written = writtenIn(texts);
  return written.length === 0
    ? []
    : [{ kind, id, name, written: new Set(builtIn ? [...written, 'en', 'ar'] : written) }];
};

export const readBrandTexts = async (tx: DbTransaction, brandId: string): Promise<BrandText[]> => {
  // One transaction is one connection, so these run one after another.
  const [widget] = await tx
    .select({ appearance: widgetSettings.appearance, conversation: widgetSettings.conversation })
    .from(widgetSettings)
    .where(eq(widgetSettings.brandId, brandId));
  const [email] = await tx
    .select({ templates: emailOutboundSettings.autoReplyTemplates })
    .from(emailOutboundSettings)
    .where(eq(emailOutboundSettings.brandId, brandId));
  const [form] = await tx
    .select({ thankYou: webFormSettings.thankYou, fields: webFormSettings.fields })
    .from(webFormSettings)
    .where(eq(webFormSettings.brandId, brandId));
  const [ai] = await tx
    .select({ modes: aiSettings.modes })
    .from(aiSettings)
    .where(eq(aiSettings.brandId, brandId));
  const bots = await tx
    .select({
      id: telegramBots.id,
      name: telegramBots.displayName,
      en: telegramBots.welcomeEn,
      ar: telegramBots.welcomeAr,
      translations: telegramBots.welcomeTranslations,
    })
    .from(telegramBots)
    .where(eq(telegramBots.brandId, brandId))
    .orderBy(asc(telegramBots.createdAt));
  const departmentRows = await tx
    .select({
      id: departments.id,
      en: departments.name,
      ar: departments.nameAr,
      translations: departments.translations,
    })
    .from(departments)
    .where(eq(departments.brandId, brandId))
    .orderBy(asc(departments.sortOrder), asc(departments.name));
  const fields = await tx
    .select({
      id: customFieldDefs.id,
      key: customFieldDefs.key,
      en: customFieldDefs.label,
      ar: customFieldDefs.labelAr,
      translations: customFieldDefs.translations,
    })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.brandId, brandId), eq(customFieldDefs.target, 'ticket')))
    .orderBy(asc(customFieldDefs.sortOrder));
  const categories = await tx
    .select({
      id: hcCategories.id,
      names: hcCategories.names,
      descriptions: hcCategories.descriptions,
    })
    .from(hcCategories)
    .where(eq(hcCategories.brandId, brandId))
    .orderBy(asc(hcCategories.position));
  const sections = await tx
    .select({ id: hcSections.id, names: hcSections.names })
    .from(hcSections)
    .where(eq(hcSections.brandId, brandId))
    .orderBy(asc(hcSections.position));
  const [site] = await tx
    .select({ links: hcSettings.links })
    .from(hcSettings)
    .where(eq(hcSettings.brandId, brandId));
  const replies = await tx
    .select({
      id: cannedResponses.id,
      name: cannedResponses.name,
      kind: cannedResponses.kind,
      bodies: cannedResponses.bodies,
    })
    .from(cannedResponses)
    .where(and(eq(cannedResponses.brandId, brandId), isNull(cannedResponses.ownerId)))
    .orderBy(asc(cannedResponses.name));

  // A field is a customer's to read only where one of their forms asks for it.
  const asked = new Set<string>(
    [
      ...(form?.fields ?? []).flatMap((field) =>
        field.shown ? [customKeyOfRef(field.field)] : [],
      ),
      ...(
        (widget?.conversation as { prechatFields?: { key?: string }[] } | undefined)
          ?.prechatFields ?? []
      ).map((field) => field.key),
    ].filter((key): key is string => typeof key === 'string'),
  );

  const appearance = (widget?.appearance ?? {}) as Texts & { greetingTranslations?: Texts };
  const templates = (email?.templates ?? {}) as Partial<Record<string, Texts>>;
  const modes = parseAiAssistantModes(ai?.modes);
  const links = hcLinksSchema.safeParse(site?.links).data;
  const acknowledgment = templates.acknowledgment ?? {};
  const outOfHours = templates.outOfHours ?? {};

  return [
    ...textOf('chat_greeting', {
      ...appearance.greetingTranslations,
      en: appearance.greetingEn,
      ar: appearance.greetingAr,
    }),
    ...textOf('email_acknowledgment', acknowledgment, { builtIn: true }),
    ...textOf('email_out_of_hours', outOfHours, { builtIn: true }),
    ...textOf('web_form_thank_you', form?.thankYou ?? {}, { builtIn: true }),
    ...textOf(
      'ai_handoff',
      {
        ...modes.handoffMessage.translations,
        en: modes.handoffMessage.en,
        ar: modes.handoffMessage.ar,
      },
      { builtIn: true },
    ),
    ...bots.flatMap(({ id, name, en, ar, translations }) =>
      textOf('telegram_welcome', { ...translations, en, ar }, { id, name, builtIn: true }),
    ),
    ...departmentRows.flatMap(({ id, en, ar, translations }) =>
      textOf('department_name', { ...translations, en, ar }, { id, name: en }),
    ),
    ...fields
      .filter((field) => asked.has(field.key))
      .flatMap(({ id, en, ar, translations }) =>
        textOf('field_label', { ...translations, en, ar }, { id, name: en }),
      ),
    ...categories.flatMap(({ id, names }) =>
      textOf('category_name', names, { id, name: names.en || names.ar || null }),
    ),
    ...categories.flatMap(({ id, names, descriptions }) =>
      textOf('category_description', descriptions, { id, name: names.en || names.ar || null }),
    ),
    ...sections.flatMap(({ id, names }) =>
      textOf('section_name', names, { id, name: names.en || names.ar || null }),
    ),
    ...[...(links?.header ?? []), ...(links?.footer ?? [])].flatMap((link) =>
      textOf(
        'help_center_link',
        { ...link.translations, en: link.labelEn, ar: link.labelAr },
        { name: link.labelEn || link.labelAr },
      ),
    ),
    ...replies.flatMap(({ id, name, kind, bodies }) =>
      textOf(kind === 'macro' ? 'macro' : 'canned_response', bodies, { id, name }),
    ),
  ];
};
