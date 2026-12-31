import type { EmailDelivery } from '@helpdock/db';
import { describe, expect, it } from 'vitest';
import { deliveryRow, MESSAGE, TICKET } from '../testing/email-fixtures.js';
import type { EmailAuthor, PortalReach, SendFacts } from './email.repository.js';
import { autoRepliesFrom, templatesFor } from './outgoing-settings.js';
import { renderDelivery, signatureFor } from './render-delivery.js';

const LINA: EmailAuthor = {
  name: 'Lina Haddad',
  publicName: null,
  jobTitleEn: null,
  jobTitleAr: null,
  publicPhone: null,
  signatureEn: 'Lina Haddad\nBilling team',
  signatureAr: null,
};

const facts: SendFacts = {
  ticket: { id: TICKET, reference: 'HD-1042', subject: 'Refund not received', contactId: null },
  brandName: 'Helpdock',
  departmentName: 'Billing',
  contactName: 'Mona Khalil',
  isSpam: false,
  message: {
    bodyHtml: '<p>Your refund was issued.</p>',
    bodyText: 'Your refund was issued.',
    authorId: 'lina',
    authorType: 'staff',
  },
  author: LINA,
  replyTarget: null,
  transcript: [],
  portal: null,
};

const thread = { inReplyTo: '<customer@mail.example>', references: ['<customer@mail.example>'] };
const templates = (kind: 'acknowledgment' | 'outOfHours') => templatesFor(undefined, kind);

describe('renderDelivery, an agent reply', () => {
  const message = renderDelivery({
    appUrl: 'https://desk.test',
    delivery: deliveryRow(),
    facts,
    thread,
    templates,
  });

  it('goes out as "Agent via Department" with the frozen addressing', () => {
    expect(message.from).toEqual({
      address: 'billing@helpdock.io',
      name: 'Lina via Helpdock Billing',
    });
    expect(message.to).toEqual({ address: 'mona@example.com', name: 'Mona Khalil' });
    expect(message.cc).toEqual([{ address: 'karim@acme.de' }]);
    expect(message.replyTo).toBe('billing-replies@helpdock.io');
  });

  it('carries the deterministic Message-ID and threads under the customer', () => {
    expect(message.messageId).toBe(`<hd.m.${MESSAGE}@helpdock.io>`);
    expect(message.inReplyTo).toBe('<customer@mail.example>');
    expect(message.references).toEqual(['<customer@mail.example>']);
    expect(message.headers).toBeUndefined();
  });

  it('keeps the reference in the subject and draws the marker, body and signature', () => {
    expect(message.subject).toBe('Re: [HD-1042] Refund not received');
    expect(message.html).toContain('##- Please type your reply above this line -##');
    expect(message.html).toContain('<p>Your refund was issued.</p>');
    expect(message.text).toContain('Billing team');
  });
});

describe('renderDelivery, an auto-reply', () => {
  const delivery = deliveryRow({
    kind: 'acknowledgment',
    ticketMessageId: null,
    ccAddresses: [],
    replyTo: null,
    toName: null,
    locale: 'ar',
  });
  const message = renderDelivery({
    appUrl: 'https://desk.test',
    delivery,
    facts: { ...facts, message: null, author: null },
    thread: { inReplyTo: undefined, references: [] },
    templates,
  });

  it('fills the template in the contact language and carries the loop-protection headers', () => {
    expect(message.subject).toBe('[HD-1042] استلمنا رسالتك');
    expect(message.text).toContain('مرحباً Mona');
    expect(message.headers).toMatchObject({ 'Auto-Submitted': 'auto-replied', Precedence: 'bulk' });
    expect(message.from).toEqual({ address: 'billing@helpdock.io', name: 'Helpdock Billing' });
  });

  it('has no reply marker, no signature and no In-Reply-To', () => {
    expect(message.html).not.toContain('##-');
    expect(message.inReplyTo).toBeUndefined();
    expect(message.replyTo).toBeUndefined();
    expect(message.html).toContain('dir="rtl"');
  });

  it("uses the brand's own wording for the out-of-hours reply", () => {
    const own = autoRepliesFrom(undefined).outOfHours.templates;
    const rendered = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ kind: 'out_of_hours', ticketMessageId: null, locale: 'en' }),
      facts,
      thread: { inReplyTo: undefined, references: [] },
      templates: () => ({
        ...own,
        en: { subject: 'Closed now', body: 'Back at 9, {{contact.first_name}}.' },
      }),
    });

    expect(rendered.subject).toBe('Closed now');
    expect(rendered.text).toContain('Back at 9, Mona.');
  });
});

describe('signatureFor', () => {
  const author = (overrides: Partial<EmailAuthor> = {}): EmailAuthor => ({ ...LINA, ...overrides });
  const context = { brandName: 'Helpdock', departmentName: 'Billing' };

  it('falls back from an empty Arabic signature to the English one', () => {
    expect(signatureFor(LINA, 'ar', context)).toBe('Lina Haddad\nBilling team');
    expect(signatureFor(author({ signatureEn: 'Lina', signatureAr: 'لينا' }), 'ar', context)).toBe(
      'لينا',
    );
  });

  it('is null when the author has none, or there is no author', () => {
    expect(signatureFor(author({ signatureEn: '  ' }), 'en', context)).toBeNull();
    expect(signatureFor(null, 'en', context)).toBeNull();
  });

  it('fills the agent placeholders from the public profile (M14-12)', () => {
    const signed = author({
      publicName: 'Lina',
      jobTitleEn: 'Billing specialist',
      jobTitleAr: 'أخصائية الفوترة',
      publicPhone: '+966551234567',
      signatureEn: '{{agent.name}}\n{{agent.title}} · {{brand.name}}\n{{agent.phone}}',
      signatureAr: '{{agent.name}}\n{{agent.title}} · {{department.name}}',
    });

    expect(signatureFor(signed, 'en', context)).toBe(
      'Lina\nBilling specialist · Helpdock\n+966551234567',
    );
    expect(signatureFor(signed, 'ar', context)).toBe('Lina\nأخصائية الفوترة · Billing');
  });

  it('drops the line of a placeholder the person left empty, and never prints the full name unasked', () => {
    const signed = author({
      signatureEn: '{{agent.name}}\n{{agent.title}} · {{brand.name}}\n{{agent.phone}}',
    });

    expect(signatureFor(signed, 'en', context)).toBe('Lina\nHelpdock');
    expect(signatureFor(signed, 'en', context)).not.toContain('Haddad');
  });
});

describe('the From name of an agent reply (M14-12)', () => {
  it('shows the public name and never the full one', () => {
    const named = { ...facts, author: { ...LINA, publicName: 'Lina H' } };
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow(),
      facts: named,
      thread,
      templates,
    });

    expect(message.from?.name).toContain('Lina H');
    expect(message.from?.name).not.toContain('Haddad');
  });

  it('falls back to the first name when no public name is set', () => {
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow(),
      facts,
      thread,
      templates,
    });

    expect(message.from?.name).toContain('Lina');
    expect(message.from?.name).not.toContain('Haddad');
  });
});

describe('renderDelivery, a widget transcript (M4-08)', () => {
  const delivery = deliveryRow({
    kind: 'transcript',
    ticketMessageId: null,
    ccAddresses: [],
    toName: null,
    toAddress: 'visitor@example.com',
    messageId: '<hd.t.delivery@helpdock.io>',
  });
  const message = renderDelivery({
    appUrl: 'https://desk.test',
    delivery,
    facts: {
      ...facts,
      message: null,
      author: null,
      transcript: [
        {
          from: 'visitor',
          agentName: null,
          text: 'Where is <my> order?',
          at: new Date('2026-09-27T10:00:00Z'),
        },
        {
          from: 'agent',
          agentName: 'Lina',
          text: 'On its way.',
          at: new Date('2026-09-27T10:01:00Z'),
        },
      ],
    },
    thread: { inReplyTo: undefined, references: [] },
    templates,
  });

  it('carries the conversation, escaped, to the address typed and nobody else', () => {
    expect(message.subject).toBe('Your chat with Helpdock [HD-1042]');
    expect(message.to).toEqual({ address: 'visitor@example.com' });
    expect(message.cc).toEqual([]);
    expect(message.html).toContain('Where is &lt;my&gt; order?');
    expect(message.text).toContain('Lina · ');
    expect(message.text).toContain('This email holds this conversation only');
  });

  it('is not an auto-reply, so it carries no loop-protection headers and no reply marker', () => {
    expect(message.headers).toBeUndefined();
    expect(message.html).not.toContain('##-');
  });
});

describe('renderDelivery, a transcript with a record answer (M24-09)', () => {
  it('says the answer is private in its place', () => {
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ kind: 'transcript', ticketMessageId: null, toName: null }),
      facts: {
        ...facts,
        message: null,
        author: null,
        transcript: [
          {
            from: 'agent',
            agentName: null,
            text: '',
            withheld: true,
            at: new Date('2026-09-27T10:01:00Z'),
          },
        ],
      },
      thread: { inReplyTo: undefined, references: [] },
      templates,
    });

    expect(message.text).toContain('This answer is private and is not included here.');
  });
});

describe('renderDelivery, a reply aimed at one email (M14-31)', () => {
  const target = {
    messageId: 'msg-1205@mail.example.com',
    references: ['msg-1148@mail.example.com', 'msg-1205@mail.example.com'],
    senderName: 'Mona Khalil',
    sentAt: new Date('2026-11-10T12:05:00Z'),
    arrivedAt: new Date('2026-11-10T12:05:30Z'),
    text: 'One more thing: can you also send the invoice for order 8790?',
  };

  it('appends the quote under the reply, in the customer language, in both parts', () => {
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow(),
      facts: { ...facts, replyTarget: target },
      thread,
      templates,
    });

    expect(message.text).toContain('On Tue, 10 Nov 2026 at 12:05 UTC, Mona Khalil wrote:');
    expect(message.text).toContain('> One more thing: can you also send the invoice');
    expect(message.html).toContain('<blockquote');
    expect(message.html).toContain('Mona Khalil wrote:');
    // Before the `-- ` delimiter, which a text client reads as the start of the signature.
    expect(message.text.indexOf('> One more')).toBeLessThan(message.text.indexOf('-- \n'));
    expect(message.text.indexOf('-- \n')).toBeLessThan(message.text.indexOf('Billing team'));
  });

  it('writes the intro in Arabic for an Arabic customer', () => {
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ locale: 'ar' }),
      facts: { ...facts, replyTarget: { ...target, senderName: 'منى خليل' } },
      thread,
      templates,
    });

    expect(message.text).toContain('كتب منى خليل:');
    expect(message.text).toContain('12:05');
  });

  it('draws no quote for an ordinary reply', () => {
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow(),
      facts,
      thread,
      templates,
    });

    expect(message.html).not.toContain('<blockquote');
    expect(message.text).not.toContain('wrote:');
  });

  it('never quotes into an auto-reply', () => {
    const message = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ kind: 'acknowledgment', ticketMessageId: null }),
      facts: { ...facts, message: null, author: null, replyTarget: target },
      thread: { inReplyTo: undefined, references: [] },
      templates,
    });

    expect(message.html).not.toContain('<blockquote');
  });
});

describe('renderDelivery, the portal link (M21-07)', () => {
  const BILLING_DEPARTMENT = 'department-billing';
  const portal: PortalReach = {
    departmentIds: 'all',
    ticketDepartmentId: BILLING_DEPARTMENT,
    ticketEligible: true,
    recipientContactId: 'mona',
    primaryDomain: 'help.helpdock.io',
  };
  const owned: SendFacts = { ...facts, ticket: { ...facts.ticket, contactId: 'mona' }, portal };
  const link = 'https://help.helpdock.io/tickets/HD-1042?lang=en';

  const render = (
    overrides: {
      kind?: EmailDelivery['kind'];
      locale?: 'en' | 'ar';
      facts?: SendFacts;
      appUrl?: string;
    } = {},
  ) =>
    renderDelivery({
      appUrl: overrides.appUrl ?? 'https://desk.test',
      delivery: deliveryRow({
        kind: overrides.kind ?? 'reply',
        locale: overrides.locale ?? 'en',
      }),
      facts: overrides.facts ?? owned,
      thread,
      templates,
      survey: { links: ['https://desk.test/csat/t?rating=1'], closedBy: null },
    });

  it.each(['reply', 'acknowledgment', 'out_of_hours', 'csat'] as const)(
    'links a %s email to the ticket page',
    (kind) => {
      const message = render({ kind });

      expect(message.text).toContain(`View this ticket: ${link}\n`);
      expect(message.html).toContain(`href="${link}"`);
    },
  );

  it('never links a transcript (DOMAIN-RULES §4.1)', () => {
    expect(render({ kind: 'transcript' }).text).not.toContain('/tickets/');
  });

  it('writes the words and the page in the customer language', () => {
    const message = render({ locale: 'ar' });

    expect(message.text).toContain(
      'عرض هذه التذكرة: https://help.helpdock.io/tickets/HD-1042?lang=ar\nتسجّل الدخول برابط',
    );
  });

  it('uses the help center path on APP_URL while the brand has no domain', () => {
    const message = render({ facts: { ...owned, portal: { ...portal, primaryDomain: null } } });

    expect(message.text).toContain(
      `View this ticket: https://desk.test/hc/${deliveryRow().brandId}/tickets/HD-1042?lang=en`,
    );
  });

  it('links a ticket of a department the portal shows', () => {
    const listed = { ...portal, departmentIds: [BILLING_DEPARTMENT] };

    expect(render({ facts: { ...owned, portal: listed } }).text).toContain(link);
  });

  it.each<[string, Partial<SendFacts>]>([
    ['the brand is not active or has the portal off', { portal: null }],
    [
      'the ticket is deleted, merged away or spam',
      { portal: { ...portal, ticketEligible: false } },
    ],
    ['the department is hidden', { portal: { ...portal, departmentIds: ['another'] } }],
    ['the address is nobody’s', { portal: { ...portal, recipientContactId: null } }],
    ['the address is another contact’s', { portal: { ...portal, recipientContactId: 'karim' } }],
    ['the ticket has no contact', { ticket: { ...owned.ticket, contactId: null } }],
    [
      'the reference is one the portal cannot read',
      { ticket: { ...owned.ticket, reference: '1' } },
    ],
  ])('sends the email without a link when %s', (_reason, change) => {
    const message = render({ facts: { ...owned, ...change } });

    expect(message.text).toContain('Your refund was issued.');
    expect(message.text).not.toContain('View this ticket');
    expect(message.html).not.toContain('/tickets/');
  });

  it('sends the email without a link when no address can be built', () => {
    const message = render({
      appUrl: 'not a url',
      facts: { ...owned, portal: { ...portal, primaryDomain: null } },
    });

    expect(message.text).toContain('Your refund was issued.');
    expect(message.text).not.toContain('View this ticket');
  });
});

describe('signatureFor a third language (M17-01)', () => {
  const signed = (signatureEn: string | null, signatureAr: string | null): EmailAuthor => ({
    name: 'Lina Haddad',
    publicName: null,
    jobTitleEn: null,
    jobTitleAr: null,
    publicPhone: null,
    signatureEn,
    signatureAr,
  });
  const context = { brandName: 'Helpdock', departmentName: 'Billing' };

  it('takes the signature of the brand’s default language, else the English one', () => {
    const both = signed('Lina', 'لينا');

    expect(signatureFor(both, 'fr', { ...context, brandLocale: 'ar' })).toBe('لينا');
    expect(signatureFor(both, 'fr', { ...context, brandLocale: 'de' })).toBe('Lina');
  });

  it('takes the only one written', () => {
    expect(signatureFor(signed(null, 'لينا'), 'fr', context)).toBe('لينا');
  });
});

describe('the brand’s wording in other languages (M17-10)', () => {
  const French = '<img src=x onerror=alert(1)>';
  const authored: EmailAuthor = { ...LINA, signatureTranslations: { fr: French } };
  const offering = {
    ...facts,
    author: authored,
    enabledLocales: ['en', 'ar', 'fr'] as const,
    brandLocale: 'en' as const,
  };
  const reply = () =>
    renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ locale: 'fr' }),
      facts: offering,
      thread,
      templates,
    });

  it('signs a French reply with the French signature, escaped', () => {
    const message = reply();

    expect(message.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(message.html).not.toContain('<img src=x');
  });

  it('skips the French signature once the brand stops French', () => {
    const signature = signatureFor(authored, 'fr', {
      brandName: 'Helpdock',
      departmentName: 'Billing',
      enabledLocales: ['en', 'ar'],
    });

    expect(signature).toBe('Lina Haddad\nBilling team');
  });

  it('sends the French auto-reply wording, escaped', () => {
    const rendered = renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ kind: 'acknowledgment', ticketMessageId: null, locale: 'fr' }),
      facts: offering,
      thread: { inReplyTo: undefined, references: [] },
      templates: (kind) => ({
        ...templatesFor(undefined, kind),
        translations: { fr: { subject: 'Reçu', body: French } },
      }),
    });

    expect(rendered.subject).toBe('Reçu');
    expect(rendered.html).not.toContain('<img src=x');
  });

  const autoReplyIn = (
    locale: 'fr' | 'ar',
    changes: Partial<ReturnType<typeof templates>>,
  ): string =>
    renderDelivery({
      appUrl: 'https://desk.test',
      delivery: deliveryRow({ kind: 'acknowledgment', ticketMessageId: null, locale }),
      facts: offering,
      thread: { inReplyTo: undefined, references: [] },
      templates: (kind) => ({ ...templates(kind), ...changes }),
    }).subject;

  it('sends the shipped French auto-reply when the brand wrote none', () => {
    expect(autoReplyIn('fr', {})).toContain('Nous avons bien reçu votre message');
  });

  it('sends the brand’s English to a French reader when that is all it wrote', () => {
    expect(autoReplyIn('fr', { en: { subject: 'Got it', body: 'Hello' } })).toBe('Got it');
  });

  it('keeps the Arabic wording for an Arabic reader when only the English was changed', () => {
    expect(autoReplyIn('ar', { en: { subject: 'Got it', body: 'Hello' } })).toBe(
      autoReplyIn('ar', {}),
    );
  });
});
