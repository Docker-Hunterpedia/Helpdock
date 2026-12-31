import { brandDomains, customFieldDefs, type DbTransaction } from '@helpdock/db';
import type { BrandLocales } from '@helpdock/i18n';
import type {
  CaptchaChallenge,
  WidgetAvailability,
  WidgetConfig,
  WidgetLocale,
  WidgetPrechatFieldView,
  WidgetPresence,
} from '@helpdock/schemas';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { nameFor } from '../brands/brand-locales.js';
import type { BrandCaptchaKeys, CaptchaKeysReader } from '../captcha/captcha-keys.js';
import type { PowCaptcha } from '../captcha/pow-captcha.js';
import type { HelpCenterFeedback } from '../help-center/ports.js';
import { readContentPolicy } from '../media/content-policy.js';
import type { BusinessHoursService } from '../sla/business-hours.service.js';
import { popularSummaries, WIDGET_POPULAR_ARTICLES } from './article-view.js';
import type { OnlineAgents } from './online-agents.js';
import { canBeAskedInPrechat } from './prechat-fields.js';
import type { ResolvedWidgetSettings } from './resolved-settings.js';
import { WidgetFailure } from './widget-failure.js';
import type { WidgetGate, WidgetRequestFacts, WidgetScope } from './widget-gate.js';
import { calendarHours } from './widget-hours.js';
import { widgetConfigLocale } from './widget-settings.repository.js';
import { greetingIn, widgetThemeOf } from './widget-theme.js';

/**
 * `GET /api/widget/:brandId/config` and `…/availability` (M4-06, M4-08).
 *
 * Nothing here is secret: it is what any page on an allowed origin needs for
 * the widget's first paint. The CAPTCHA appears only when the brand switched
 * it on *and* saved both keys, so a half-configured brand never shows a
 * challenge its api could not verify.
 *
 * Availability is the brand's calendar (M3-01's `BusinessHoursService`, the
 * brand's own hours and holidays) and M0-13's presence: whether anybody of
 * the brand is online right now, and who, when the brand shows agents.
 */

export class WidgetConfigService {
  readonly #gate: WidgetGate;
  readonly #businessHours: Pick<BusinessHoursService, 'calendarFor'>;
  readonly #online: Pick<OnlineAgents, 'presence' | 'presenceIn'>;
  readonly #captcha: CaptchaKeysReader;
  readonly #pow: Pick<PowCaptcha, 'issue'>;
  readonly #assetOrigin: string;
  readonly #popular: Pick<HelpCenterFeedback, 'popular'>;

  constructor(deps: {
    readonly gate: WidgetGate;
    readonly businessHours: Pick<BusinessHoursService, 'calendarFor'>;
    readonly online: Pick<OnlineAgents, 'presence' | 'presenceIn'>;
    readonly captcha: CaptchaKeysReader;
    /** Issues the built-in check's challenges (ADR 0052). */
    readonly pow: Pick<PowCaptcha, 'issue'>;
    /** `APP_URL`: where the api serves `widget.js` and the widget's fonts. */
    readonly assetOrigin: string;
    /** M5-10: the help center's popular list. */
    readonly popular: Pick<HelpCenterFeedback, 'popular'>;
  }) {
    this.#gate = deps.gate;
    this.#businessHours = deps.businessHours;
    this.#online = deps.online;
    this.#captcha = deps.captcha;
    this.#pow = deps.pow;
    this.#assetOrigin = deps.assetOrigin;
    this.#popular = deps.popular;
  }

  async config(
    brandId: string,
    facts: WidgetRequestFacts,
    requestedLocale?: WidgetLocale,
    wantedLocales?: string,
    now: Date = new Date(),
  ): Promise<WidgetConfig> {
    const config = await this.#settingsConfig(brandId, facts, requestedLocale, wantedLocales, now);
    // M5-10. After the gate, in the help center's own transaction: the public
    // audience only, most viewed first.
    const popular = await this.#popular.popular({
      brandId,
      audience: 'public',
      locale: config.locale,
      limit: WIDGET_POPULAR_ARTICLES,
    });
    return { ...config, popularArticles: popularSummaries(popular, config.helpCenterUrl) };
  }

  #settingsConfig(
    brandId: string,
    facts: WidgetRequestFacts,
    requestedLocale: WidgetLocale | undefined,
    wantedLocales: string | undefined,
    now: Date,
  ): Promise<WidgetConfig> {
    return this.#gate.brand(brandId, facts, async (scope) => {
      const { tx, brand, settings } = scope;
      const keys = settings.captchaEnabled ? await this.#captcha.forBrand(brandId, tx) : null;
      const locale = widgetConfigLocale(brand, requestedLocale, wantedLocales);
      const fields = await prechatFields(tx, settings, locale, brand);

      return {
        brandId,
        brandName: brand.name,
        defaultLocale: brand.defaultLocale,
        locale,
        mode: settings.appearance.mode,
        // The other languages stay here: a visitor gets the one greeting that is theirs.
        appearance: { ...settings.appearance, greetingTranslations: undefined },
        theme: widgetThemeOf(settings.appearance, this.#assetOrigin),
        greeting: greetingIn(
          settings.appearance,
          locale,
          brand.defaultLocale,
          brand.enabledLocales,
        ),
        prechat: {
          enabled: settings.conversation.prechatEnabled,
          fields,
        },
        contactForm: { fields: fields.filter((field) => field.kind === 'custom') },
        showAgentIdentity: settings.conversation.showAgentIdentity,
        whenUnavailable: settings.conversation.whenUnavailable,
        transcriptEnabled: settings.conversation.transcriptEnabled,
        contentPolicy: readContentPolicy(brand.contentPolicy),
        captcha: keys === null ? null : captchaView(keys),
        signedIdentity: settings.signedIdentityEnabled,
        availability: await this.availabilityIn(scope, now),
        // Filled in by `config` once the gate has passed.
        popularArticles: [],
        helpCenterUrl: await helpCenterUrlOf(tx),
        // DESIGN §6.6: "removable per licence terms in the admin", which has
        // no switch yet, so every brand shows it.
        showPoweredBy: true,
      };
    });
  }

  /**
   * The built-in check's work before a first message (ADR 0052): only for a
   * brand that turned the check on with `pow`, from an allowed origin. Each
   * call is a new challenge, so "Try again" and an expiring one both ask here.
   */
  challenge(brandId: string, facts: WidgetRequestFacts): Promise<CaptchaChallenge> {
    return this.#gate.brand(brandId, facts, async ({ tx, settings }) => {
      const keys = settings.captchaEnabled ? await this.#captcha.forBrand(brandId, tx) : null;
      if (keys?.provider !== 'pow') {
        throw new WidgetFailure('not_found', 'This brand does not ask for the built-in check');
      }
      return this.#pow.issue(brandId, keys.difficulty, 'widget-first-message');
    });
  }

  availability(
    brandId: string,
    facts: WidgetRequestFacts,
    now: Date = new Date(),
  ): Promise<WidgetAvailability> {
    return this.#gate.brand(brandId, facts, (scope) => this.availabilityIn(scope, now));
  }

  async availabilityIn(scope: WidgetScope, now: Date): Promise<WidgetAvailability> {
    const calendar = await this.#businessHours.calendarFor(scope.brand.id, null, scope.tx);

    return {
      ...calendarHours(calendar, now),
      ...(await this.#online.presenceIn(scope.tx, scope.brand.id, scope.settings)),
    };
  }

  /** The `presence` frame: what a presence change, a new socket or a new stream is told. */
  presence(brandId: string): Promise<WidgetPresence> {
    return this.#online.presence(brandId);
  }
}

/** The form's fields as the widget renders them; a custom field that was deleted is left out. */
const prechatFields = async (
  tx: DbTransaction,
  settings: ResolvedWidgetSettings,
  locale: WidgetLocale,
  brand: BrandLocales,
): Promise<WidgetPrechatFieldView[]> => {
  const keys = settings.conversation.prechatFields.flatMap((field) =>
    field.kind === 'custom' ? [field.key] : [],
  );
  const defs =
    keys.length === 0
      ? []
      : await tx
          .select()
          .from(customFieldDefs)
          .where(and(eq(customFieldDefs.target, 'ticket'), inArray(customFieldDefs.key, keys)));
  const byKey = new Map(defs.map((def) => [def.key, def]));

  return settings.conversation.prechatFields.flatMap((field): WidgetPrechatFieldView[] => {
    if (field.kind !== 'custom') {
      return [
        {
          key: field.kind,
          kind: field.kind,
          required: field.required,
          label: null,
          type: field.kind === 'email' ? 'email' : 'text',
          options: [],
        },
      ];
    }
    const def = byKey.get(field.key);
    // A person field is staff-only, and the pre-chat offers no country picker
    // (M14-27, M23-03): the visitor is asked neither.
    return def === undefined || !canBeAskedInPrechat(def.type)
      ? []
      : [
          {
            key: def.key,
            kind: 'custom',
            required: field.required,
            label: nameFor(
              { en: def.label, ar: def.labelAr, translations: def.translations },
              locale,
              brand,
            ),
            type: def.type,
            options: def.options,
          },
        ];
  });
};

/**
 * The brand's help center on its primary verified domain (M5-07), or null
 * while it has none. The request's transaction is scoped to the one brand, so
 * row-level security keeps every other brand's domains out of this read.
 */
export const helpCenterUrlOf = async (tx: DbTransaction): Promise<string | null> => {
  const [primary] = await tx
    .select({ domain: brandDomains.domain })
    .from(brandDomains)
    .where(
      and(
        eq(brandDomains.kind, 'helpcenter'),
        eq(brandDomains.isPrimary, true),
        isNotNull(brandDomains.verifiedAt),
      ),
    )
    .limit(1);
  return primary === undefined ? null : `https://${primary.domain}`;
};

/** What the widget needs to draw the check: the built-in one has no site key. */
const captchaView = (keys: BrandCaptchaKeys): NonNullable<WidgetConfig['captcha']> =>
  keys.provider === 'pow'
    ? { provider: 'pow', siteKey: '' }
    : { provider: keys.provider, siteKey: keys.siteKey };
