import { describe, expect, it } from 'vitest';
import { newTicketMain } from './new-ticket-pages.js';

describe('the New ticket form with a refused multi-select', () => {
  it('marks the group invalid and lets focus land on it', () => {
    const html = newTicketMain({
      t: (key) => key,
      locale: 'en',
      action: '/tickets/new',
      cancelHref: '/tickets',
      csrf: 'csrf',
      address: 'mona@acme.example',
      form: {
        departments: [],
        fields: [
          {
            field: 'custom_topics',
            label: 'Topics',
            type: 'multi_select',
            required: true,
            options: ['Billing', 'Shipping'],
          },
        ],
        attachments: null,
        privateOption: null,
        about: null,
      },
      state: {
        values: new Map(),
        department: '',
        private: false,
        errors: new Map([['custom_topics', 'required']]),
        fileName: null,
        key: 'key',
      },
    });

    const group = /<fieldset[^>]*>/.exec(html)?.[0];
    expect(group).toContain('aria-invalid="true"');
    expect(group).toContain('tabindex="-1"');
  });
});
