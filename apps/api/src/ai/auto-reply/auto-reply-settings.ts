import type { KnowledgeLocale } from '@helpdock/ai';
import { aiSettings, type DbTransaction } from '@helpdock/db';
import {
  type BrandLocales,
  type CustomerLocale,
  offeredTexts,
  resolveBrandText,
} from '@helpdock/i18n';
import {
  type AiAutoReplyChannel,
  parseAiAssistantModes,
  type TicketChannel,
} from '@helpdock/schemas';
import { eq } from 'drizzle-orm';

/**
 * What auto-reply needs of a brand's assistant modes (M7-10's
 * `ai_settings.modes`) for one conversation: null when auto-reply is off on
 * its channel. Whether the answer counts as the first response is the
 * brand's `aiCountsAsFirstResponse`, which the SLA engine reads itself.
 */
export interface AutoReplySettings {
  readonly threshold: number;
  /**
   * The brand’s handoff wording, or the built-in one.
   * `locale` is the language the message was written in; `reader` the ticket's
   * customer language and brand, for a brand that wrote the handoff in others.
   */
  handoffMessage(
    locale: KnowledgeLocale,
    reader?: BrandLocales & { readonly locale: CustomerLocale },
  ): string;
}

export type AutoReplySettingsReader = (
  tx: DbTransaction,
  brandId: string,
  channel: TicketChannel,
) => Promise<AutoReplySettings | null>;

/** What the assistant says when it hands off and the brand wrote nothing of its own. */
export const DEFAULT_HANDOFF_MESSAGES: Readonly<Record<KnowledgeLocale, string>> = {
  en: "I'm not sure about this one, so I'm passing you to the team rather than guess. Someone will reply here shortly.",
  ar: 'لست متأكداً من الإجابة، لذلك سأحوّلك إلى الفريق بدلاً من التخمين. سيرد عليك أحدهم هنا قريباً.',
};

/** The ticket channels auto-reply answers on, by the name the modes give them. */
const MODE_CHANNEL: Partial<Record<TicketChannel, AiAutoReplyChannel>> = {
  chat: 'widget',
  email: 'email',
  telegram: 'telegram',
};

export const readAutoReplySettings: AutoReplySettingsReader = async (tx, brandId, channel) => {
  const modeChannel = MODE_CHANNEL[channel];
  if (modeChannel === undefined) {
    return null;
  }
  const [row] = await tx
    .select({ modes: aiSettings.modes })
    .from(aiSettings)
    .where(eq(aiSettings.brandId, brandId))
    .limit(1);
  const modes = parseAiAssistantModes(row?.modes);
  const { enabled, threshold } = modes.autoReply[modeChannel];
  if (!enabled) {
    return null;
  }
  return {
    threshold,
    handoffMessage: (locale, reader) => {
      const own = modes.handoffMessage[locale].trim() || DEFAULT_HANDOFF_MESSAGES[locale];
      // Detection tells Arabic from the rest only, so a contact who speaks a
      // third language and did not write in Arabic is answered in theirs.
      if (reader === undefined || locale === 'ar') {
        return own;
      }
      const { en, ar, translations } = modes.handoffMessage;
      if (reader.locale === 'en' || reader.locale === 'ar') {
        return own;
      }
      const texts = { ...offeredTexts(translations, reader.enabledLocales), en, ar };
      return resolveBrandText(texts, reader.locale, reader.defaultLocale)?.text.trim() || own;
    },
  };
};
