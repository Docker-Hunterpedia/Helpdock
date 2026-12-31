import { semantic, typography } from '@helpdock/ui/tokens.json';
import type { MockOptions } from './mock.js';
import type {
  AgentSummary,
  AiPart,
  ArticleDetail,
  Availability,
  ContentPolicy,
  WidgetConfig,
  WidgetLocale,
  WidgetMode,
} from './types.js';

/**
 * The sample brand the boards draw (Helpdock support, Lina Haddad on Billing),
 * in both languages. Used by the unit tests and the Playwright harness only;
 * none of it reaches `widget.js`.
 */
/** The languages the sample content is written in; any other reads the English. */
type SampleLocale = 'en' | 'ar';
export const sampleLocaleOf = (locale: WidgetLocale): SampleLocale =>
  locale === 'ar' ? 'ar' : 'en';

/** M7-06: `Widget/AI-EN` and `-AR` board 1, the assistant's answer and its two sources. */
export const SAMPLE_AI_ANSWER: Record<
  SampleLocale,
  { readonly body: string; readonly ai: AiPart }
> = {
  en: {
    body: 'Card refunds show up 3 to 5 business days after we issue them [1]. We email you the moment the refund is issued [2].',
    ai: {
      kind: 'answer',
      citations: [
        {
          marker: 1,
          title: 'Refund timelines',
          url: 'https://help.example.com/en/articles/refund-timelines',
          article_id: 'refund-timelines',
        },
        {
          marker: 2,
          title: 'Returns and refunds policy',
          url: 'https://help.example.com/en/articles/start-return',
          article_id: 'start-return',
        },
      ],
      feedback: null,
    },
  },
  ar: {
    body: 'يظهر المبلغ المسترد على البطاقة بعد 3 إلى 5 أيام عمل من إصداره [1]. ونرسل لك بريداً فور إصدار الاسترداد [2].',
    ai: {
      kind: 'answer',
      citations: [
        {
          marker: 1,
          title: 'مدة استرداد المبالغ',
          url: 'https://help.example.com/ar/articles/refund-timelines',
          article_id: 'refund-timelines',
        },
        {
          marker: 2,
          title: 'سياسة الإرجاع والاسترداد',
          url: 'https://help.example.com/ar/articles/start-return',
          article_id: 'start-return',
        },
      ],
      feedback: null,
    },
  },
};

/** Board 3: the brand's handoff text, in the same bubble. */
export const SAMPLE_AI_HANDOFF: Record<SampleLocale, string> = {
  en: "I'm not sure about this one, so I'm passing you to the team rather than guess. Someone will reply here shortly.",
  ar: 'لست متأكداً من الإجابة، لذلك سأحوّلك إلى الفريق بدلاً من التخمين. سيرد عليك أحدهم هنا قريباً.',
};

/** M24-09: `Widget/AI-Record-Answer` board 1, an answer from the customer's own order. */
export const SAMPLE_AI_RECORD_ANSWER: Record<
  SampleLocale,
  { readonly body: string; readonly ai: AiPart }
> = {
  en: {
    body: 'Your order #2041 was shipped on 21 December with Aramex. The tracking number is 3401772590.',
    ai: recordAnswerPart(),
  },
  ar: {
    body: 'شُحن طلبك #2041 في 21 ديسمبر مع أرامكس. رقم التتبّع هو 3401 7725 90.',
    ai: recordAnswerPart(),
  },
};

/** Board 6: the handoff when the shop could not be asked. */
export const SAMPLE_AI_RECORDS_DOWN: Record<SampleLocale, string> = {
  en: 'We could not check your order just now. A person will reply here.',
  ar: 'تعذّر التحقق من طلبك الآن. سيرد عليك موظف هنا.',
};

/** M24-13: what the assistant writes to ask for an email, and when nothing is found. */
export const SAMPLE_AI_EMAIL_OFFER: Record<SampleLocale, string> = {
  en: 'To look up your order, confirm your email. We will send you a code.',
  ar: 'للبحث عن طلبك، أكّد بريدك الإلكتروني. سنرسل إليك رمزًا.',
};

export const SAMPLE_AI_NO_RECORDS: Record<SampleLocale, string> = {
  en: 'I found no orders for this email.',
  ar: 'لم أجد طلبات لهذا البريد.',
};

function recordAnswerPart(): AiPart {
  return {
    kind: 'answer',
    citations: [
      {
        marker: 1,
        title: '#2041',
        url: null,
        article_id: null,
        record: { type: 'Order', order: true },
      },
    ],
    feedback: null,
  };
}

export const LINA: AgentSummary = {
  id: 'agent-lina',
  name: 'Lina',
  title: 'Billing specialist',
  avatar_url: null,
};
const KARIM: AgentSummary = { id: 'agent-karim', name: 'Karim', avatar_url: null };
const SARA: AgentSummary = { id: 'agent-sara', name: 'Sara', avatar_url: null };

const MB = 1024 * 1024;

export const samplePolicy: ContentPolicy = {
  image: { enabled: true, max_bytes: 10 * MB, allowed_mime: ['image/*'] },
  video: { enabled: true, max_bytes: 25 * MB, allowed_mime: ['video/mp4', 'video/webm'] },
  voice: {
    enabled: true,
    max_bytes: 5 * MB,
    allowed_mime: ['audio/webm', 'audio/mp4', 'audio/ogg'],
    max_seconds: 120,
  },
  file: { enabled: true, max_bytes: 10 * MB, allowed_mime: ['application/pdf', 'text/plain'] },
  max_attachments_per_message: 5,
};

export type AvailabilityState = Availability['state'];

export function sampleAvailability(state: AvailabilityState): Availability {
  return {
    state,
    next_open_at: state === 'closed' ? '2026-09-27T05:00:00Z' : null,
    timezone: 'Asia/Dubai',
    agents_online: state === 'online' ? [LINA, KARIM, SARA] : [],
  };
}

const ARTICLES: Record<SampleLocale, ArticleDetail[]> = {
  en: [
    {
      id: 'refund-timelines',
      title: 'Refund timelines',
      excerpt: 'Card refunds land 3–5 business days after we issue them…',
      section: 'Returns & refunds',
      url: 'https://help.example.com/en/articles/refund-timelines',
      updated_at: '2026-09-12T10:00:00Z',
      reading_minutes: 2,
      body_html:
        '<p>We issue your refund as soon as the return reaches our warehouse. How long it takes to show depends on how you paid:</p><ul><li>Card: 3–5 business days</li><li>Bank transfer: up to 7 business days</li><li>Gift card: right away</li></ul><p>If the refund has not arrived after that, send us the order number and we will trace it with the bank.</p><script>window.hacked = true</script>',
    },
    {
      id: 'start-return',
      title: 'How to start a return',
      excerpt: 'Open your order, choose the items and print the label…',
      section: 'Returns & refunds',
      url: 'https://help.example.com/en/articles/start-return',
      updated_at: '2026-09-02T10:00:00Z',
      reading_minutes: 3,
      body_html: '<p>Open your order, choose the items and print the label.</p>',
    },
    {
      id: 'change-address',
      title: 'Change the delivery address of an order',
      excerpt: 'You can change the address until the order ships…',
      section: 'Orders',
      url: 'https://help.example.com/en/articles/change-address',
      updated_at: '2026-08-20T10:00:00Z',
      reading_minutes: 1,
      body_html: '<p>You can change the address until the order ships.</p>',
    },
    {
      id: 'gift-exchange',
      title: 'Exchanging a gift',
      excerpt: 'Use the gift receipt number instead of the order number…',
      section: 'Returns & refunds',
      url: null,
      updated_at: '2026-09-01T10:00:00Z',
      reading_minutes: 1,
      body_html: '<p>Use the gift receipt number instead of the order number.</p>',
    },
  ],
  ar: [
    {
      id: 'refund-timelines',
      title: 'مدة استرداد المبالغ',
      excerpt: 'تصل المبالغ المستردة إلى البطاقة خلال 3 إلى 5 أيام عمل…',
      section: 'الإرجاع والاسترداد',
      url: 'https://help.example.com/ar/articles/refund-timelines',
      updated_at: '2026-09-12T10:00:00Z',
      reading_minutes: 2,
      body_html:
        '<p>نصدر المبلغ المسترد فور وصول المرتجع إلى مستودعنا. تعتمد مدة ظهوره على طريقة الدفع:</p><ul><li>البطاقة: من 3 إلى 5 أيام عمل</li><li>التحويل البنكي: حتى 7 أيام عمل</li><li>بطاقة الهدية: فوراً</li></ul>',
    },
    {
      id: 'start-return',
      title: 'كيف تبدأ عملية إرجاع',
      excerpt: 'افتح طلبك واختر المنتجات واطبع الملصق…',
      section: 'الإرجاع والاسترداد',
      url: 'https://help.example.com/ar/articles/start-return',
      updated_at: '2026-09-02T10:00:00Z',
      reading_minutes: 3,
      body_html: '<p>افتح طلبك واختر المنتجات واطبع الملصق.</p>',
    },
    {
      id: 'change-address',
      title: 'تغيير عنوان التوصيل لطلب',
      excerpt: 'يمكنك تغيير العنوان حتى شحن الطلب…',
      section: 'الطلبات',
      url: 'https://help.example.com/ar/articles/change-address',
      updated_at: '2026-08-20T10:00:00Z',
      reading_minutes: 1,
      body_html: '<p>يمكنك تغيير العنوان حتى شحن الطلب.</p>',
    },
    {
      id: 'gift-exchange',
      title: 'استبدال هدية',
      excerpt: 'استخدم رقم إيصال الهدية بدلاً من رقم الطلب…',
      section: 'الإرجاع والاسترداد',
      url: null,
      updated_at: '2026-09-01T10:00:00Z',
      reading_minutes: 1,
      body_html: '<p>استخدم رقم إيصال الهدية بدلاً من رقم الطلب.</p>',
    },
  ],
};

/** The popular list is the first three; the fourth is found only by searching (M5-10). */
const POPULAR = 3;

const GREETING: Record<SampleLocale, string> = {
  en: 'Hi, welcome to Helpdock support. Ask us about orders, returns or your account and someone from the team will answer here.',
  ar: 'مرحباً بك في دعم Helpdock. اسألنا عن الطلبات أو الإرجاع أو حسابك وسيجيبك أحد أعضاء الفريق هنا.',
};

const ORDER_FIELD: Record<SampleLocale, string> = { en: 'Order number', ar: 'رقم الطلب' };

export interface SampleOptions {
  readonly mode?: WidgetMode;
  readonly availability?: AvailabilityState;
  readonly preChat?: boolean;
  readonly transcript?: boolean;
  readonly scheme?: 'light' | 'dark' | 'auto';
  readonly policy?: ContentPolicy;
  /** `pow`: the brand asks for the built-in check before the first message (ADR 0052). */
  readonly captcha?: 'pow';
}

export function sampleConfig(locale: WidgetLocale, options: SampleOptions = {}): WidgetConfig {
  const content = sampleLocaleOf(locale);
  return {
    brand: { id: 'brand-helpdock', name: 'Helpdock' },
    mode: options.mode ?? 'chat',
    default_locale: 'en',
    locale,
    theme: {
      mode: options.scheme ?? 'light',
      tokens: { light: semantic.light, dark: semantic.dark },
      radius: { md: 6, lg: 10 },
      font_family: { ...typography.fontFamily },
      fonts: [],
      launcher: { style: 'icon', label: null, position: 'inline-end' },
    },
    greeting: GREETING[content],
    availability: sampleAvailability(options.availability ?? 'online'),
    pre_chat: {
      enabled: options.preChat ?? false,
      fields: [{ key: 'order', label: ORDER_FIELD[content], type: 'text', required: false }],
    },
    contact_form: {
      fields: [{ key: 'order', label: ORDER_FIELD[content], type: 'text', required: false }],
    },
    content_policy: options.policy ?? samplePolicy,
    transcript_enabled: options.transcript ?? true,
    captcha: options.captcha === 'pow' ? { provider: 'pow', site_key: '' } : null,
    popular_articles: ARTICLES[content]
      .slice(0, POPULAR)
      .map(({ body_html, updated_at, reading_minutes, ...summary }) => summary),
    help_center_url: `https://help.example.com/${content}`,
    show_powered_by: true,
  };
}

export function sampleMockOptions(locale: WidgetLocale, options: SampleOptions = {}): MockOptions {
  return {
    config: (requested) => sampleConfig(requested, options),
    articles: ARTICLES[sampleLocaleOf(locale)],
  };
}
