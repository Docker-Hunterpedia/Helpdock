import { createI18n } from '@helpdock/i18n';
import { ticketChannelSchema } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';

/**
 * Every ticket channel has a name in both languages wherever one is drawn (M21-04:
 * `portal` is the newest). A channel added to the enum without its words would show
 * a raw key on the portal page, the ticket list, the rules screen or the routing trail.
 */
describe('the channel labels', () => {
  const places = [
    'hcSite:portal.channel',
    'tickets:channel',
    'tickets:routing.unrecorded',
    'rules:channels',
  ];

  for (const lng of ['en', 'ar'] as const) {
    it(`name every ticket channel in ${lng}, in the portal, the admin and the rules`, () => {
      const i18n = createI18n({ lng });
      for (const channel of ticketChannelSchema.options) {
        for (const place of places) {
          expect(i18n.exists(`${place}.${channel}`, { lng }), `${place}.${channel}`).toBe(true);
        }
      }
    });
  }
});
