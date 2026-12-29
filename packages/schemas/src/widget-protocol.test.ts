import { describe, expect, it } from 'vitest';
import {
  canonicalIdentityJson,
  signedIdentitySchema,
  signedSiteSchema,
  WIDGET_CSAT_COMMENT_MAX,
  WIDGET_EVENT_PAYLOADS,
  WIDGET_EVENTS,
  widgetConfigQuerySchema,
  widgetConversationEventSchema,
  widgetConversationHoursSchema,
  widgetConversationSchema,
  widgetCsatRequestSchema,
  widgetMessagesQuerySchema,
  widgetPrechatAnswersSchema,
  widgetSendRequestSchema,
  widgetStartRequestSchema,
} from './widget-protocol.js';

const CLIENT = '0192c3f0-1a2b-7c3d-8e4f-0000000000cc';

describe('canonicalIdentityJson', () => {
  it('writes the keys in a fixed order, whatever order they were built in', () => {
    expect(canonicalIdentityJson({ ts: 1, name: 'Mona', email: 'm@x.io', user_id: 'u-1' })).toBe(
      '{"user_id":"u-1","email":"m@x.io","name":"Mona","ts":1}',
    );
    expect(canonicalIdentityJson({ ts: 1, user_id: 'u-1' })).toBe('{"user_id":"u-1","ts":1}');
  });

  it('writes the signing site last', () => {
    expect(canonicalIdentityJson({ site: 'shop.example.com', ts: 1, user_id: 'u-1' })).toBe(
      '{"user_id":"u-1","ts":1,"site":"shop.example.com"}',
    );
  });
});

describe('signedSiteSchema', () => {
  it.each([
    'shop.example.com',
    'localhost:8443',
    'example.com/blog/Shop',
    'example.com:8080/متجر',
    'متجر.example.com',
    '[2001:db8::1]:8080/shop',
  ])('takes %s', (site) => {
    expect(signedSiteSchema.safeParse(site).success).toBe(true);
  });

  it.each([
    ['nothing', ''],
    ['a scheme', 'https://shop.example.com'],
    ['a trailing slash', 'shop.example.com/'],
    ['an upper-case host', 'Shop.example.com'],
    ['a space', 'shop.example.com/my shop'],
    ['surrounding space', ' shop.example.com'],
    ['credentials', 'a@shop.example.com'],
    ['a query', 'shop.example.com/a?b=1'],
    ['an empty segment', 'shop.example.com//blog'],
    ['more than 255 characters', `shop.example.com/${'a'.repeat(240)}`],
  ])('refuses %s', (_, site) => {
    expect(signedSiteSchema.safeParse(site).success).toBe(false);
  });
});

describe('signedIdentitySchema', () => {
  it('wants a lower-case hex SHA-256 signature', () => {
    const payload = { user_id: 'u-1', ts: 1 };

    expect(signedIdentitySchema.safeParse({ payload, signature: 'a'.repeat(64) }).success).toBe(
      true,
    );
    expect(signedIdentitySchema.safeParse({ payload, signature: 'A'.repeat(64) }).success).toBe(
      false,
    );
  });
});

describe('the send requests', () => {
  it('needs text or an attachment for a message, and opens a conversation with or without text', () => {
    expect(widgetSendRequestSchema.safeParse({ clientId: CLIENT, text: ' ' }).success).toBe(false);
    expect(
      widgetSendRequestSchema.safeParse({ clientId: CLIENT, text: '', attachmentIds: [CLIENT] })
        .success,
    ).toBe(true);
    expect(widgetStartRequestSchema.parse({ clientId: CLIENT }).text).toBe('');
    expect(widgetStartRequestSchema.parse({ clientId: CLIENT, text: ' hi ' }).text).toBe('hi');
    expect(widgetStartRequestSchema.safeParse({ text: 'hi' }).success).toBe(false);
  });

  it('asks the config in a language the widget speaks', () => {
    expect(widgetConfigQuerySchema.parse({ locale: 'ar' })).toEqual({ locale: 'ar' });
    expect(widgetConfigQuerySchema.parse({})).toEqual({});
    expect(widgetConfigQuerySchema.safeParse({ locale: 'fr' }).success).toBe(false);
  });

  it('defaults a catch-up to the whole thread, a hundred at a time', () => {
    expect(widgetMessagesQuerySchema.parse({})).toEqual({ after: 0, limit: 100 });
    expect(widgetMessagesQuerySchema.parse({ after: '7' }).after).toBe(7);
  });

  it('keeps custom pre-chat answers as typed', () => {
    expect(widgetPrechatAnswersSchema.parse({ custom: { plan: 'pro', seats: 3 } }).custom).toEqual({
      plan: 'pro',
      seats: 3,
    });
  });
});

describe('WIDGET_EVENT_PAYLOADS', () => {
  it('has a schema for every event the server sends', () => {
    expect(Object.keys(WIDGET_EVENT_PAYLOADS).sort()).toEqual(
      [
        WIDGET_EVENTS.message,
        WIDGET_EVENTS.receipt,
        WIDGET_EVENTS.typing,
        WIDGET_EVENTS.presence,
        WIDGET_EVENTS.queue,
        WIDGET_EVENTS.conversation,
        WIDGET_EVENTS.csat,
      ].sort(),
    );
  });

  it('lets a presence frame carry names and nothing else (M14-12 review: no photo online)', () => {
    // DOMAIN-RULES §2.10.4: a presigned photo URL is issued only for the author
    // of a message in the visitor's own conversation. The online line reaches
    // every visitor of the brand, answered or not, so a photo there would leak
    // five faces to strangers; anything smuggled under the name is stripped.
    const payload = WIDGET_EVENT_PAYLOADS[WIDGET_EVENTS.presence].parse({
      agentsOnline: true,
      agents: [{ name: 'Lina', avatarUrl: 'https://bucket.test/lina/64.webp', id: 'u-1' }],
    });

    expect(payload).toEqual({ agentsOnline: true, agents: [{ name: 'Lina' }] });
    expect(JSON.stringify(payload)).not.toContain('avatarUrl');
  });
});

describe('hours on a conversation (M7-06)', () => {
  const id = '0192c3f0-1a2b-7c3d-8e4f-0000000000aa';
  const stamp = '2026-09-25T17:40:00.000Z';
  const conversation = {
    id,
    reference: 'HD-1042',
    subject: 'Refund',
    state: 'open' as const,
    channel: 'chat' as const,
    lastSeq: 3,
    continuedById: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const hours = { open: false, nextOpenAt: '2026-09-27T05:00:00.000Z', timezone: 'Asia/Dubai' };

  it('accepts the hours on the conversation and on the conversation frame', () => {
    expect(widgetConversationSchema.parse({ ...conversation, hours }).hours).toEqual(hours);
    expect(
      widgetConversationEventSchema.parse({
        conversationId: id,
        state: 'open',
        continuedById: null,
        hours,
      }).hours,
    ).toEqual(hours);
  });

  it('accepts their absence, so a client built before this change still parses', () => {
    expect(widgetConversationSchema.parse(conversation).hours).toBeUndefined();
    expect(
      widgetConversationEventSchema.parse({
        conversationId: id,
        state: 'open',
        continuedById: null,
      }).hours,
    ).toBeUndefined();
  });

  it('keeps a null opening, which is how a calendar that never opens is sent', () => {
    expect(
      widgetConversationHoursSchema.parse({ ...hours, nextOpenAt: null }).nextOpenAt,
    ).toBeNull();
  });
});

describe('widgetCsatRequestSchema', () => {
  it('trims the comment and caps it at the card’s 1000 characters', () => {
    expect(widgetCsatRequestSchema.parse({ rating: 4, comment: '  quick  ' })).toEqual({
      rating: 4,
      comment: 'quick',
    });
    expect(
      widgetCsatRequestSchema.safeParse({
        rating: 4,
        comment: 'x'.repeat(WIDGET_CSAT_COMMENT_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it('refuses a rating outside 1 to 5', () => {
    expect(widgetCsatRequestSchema.safeParse({ rating: 0 }).success).toBe(false);
    expect(widgetCsatRequestSchema.safeParse({ rating: 6 }).success).toBe(false);
  });
});

describe('a conversation on a Meta channel (M10)', () => {
  const stamp = '2026-10-11T08:00:00.000Z';

  it.each(['whatsapp', 'messenger', 'instagram'] as const)(
    'lists a verified visitor’s %s conversation, which the widget shows read-only',
    (channel) => {
      expect(
        widgetConversationSchema.parse({
          id: '0192c3f0-1a2b-7c3d-8e4f-0000000000aa',
          reference: 'HD-1042',
          subject: 'Refund',
          state: 'open',
          channel,
          lastSeq: 1,
          continuedById: null,
          createdAt: stamp,
          updatedAt: stamp,
        }).channel,
      ).toBe(channel);
    },
  );
});
