import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../../app/routes.tsx';
import { renderApp } from '../../../test/render.tsx';
import { signedInMockApis } from '../../../test/signed-in.js';
import { ReplyTargetError } from '../../../tickets/api.js';
import { MOCK_TICKET_REFUND, MOCK_TICKET_THREE_EMAILS } from '../../../tickets/mock-api.js';

/** M17-07: the ticket list, a ticket, its details and writing, below 600 px. */

const phoneViewport = (): void => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width:599.95px'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
};

const renderPhone = async ({
  entry = '/tickets?view=all',
  role,
  arrange,
}: {
  readonly entry?: string | { pathname: string; state: unknown };
  readonly role?: 'viewer';
  /** Changes the fixtures before the app reads them. */
  readonly arrange?: (apis: Awaited<ReturnType<typeof signedInMockApis>>) => Promise<void>;
} = {}) => {
  const apis = await signedInMockApis();
  await arrange?.(apis);
  if (role !== undefined) {
    const session = await apis.auth.me();
    vi.spyOn(apis.auth, 'me').mockResolvedValue(
      session === null
        ? null
        : { ...session, user: { ...session.user, role, installAdmin: false } },
    );
  }
  const rendered = renderApp(<AppRoutes />, {
    authApi: apis.auth,
    staffApi: apis.staff,
    contactsApi: apis.contacts,
    ticketingApi: apis.ticketing,
    ticketsApi: apis.tickets,
    uploader: apis.uploader,
    initialEntries: [entry],
  });

  return { ...rendered, apis };
};

const openTicket = async (options: Parameters<typeof renderPhone>[0] = {}) => {
  const rendered = await renderPhone(options);
  await rendered.user.click(await screen.findByRole('link', { name: /HD-1042/ }));
  await screen.findByRole('region', { name: 'Ticket header' });

  return rendered;
};

const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });

beforeEach(phoneViewport);
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the ticket list below 600 px', () => {
  it('opens the views from the view name, and choosing one closes the sheet', async () => {
    const { user } = await renderPhone();
    await user.click(await screen.findByRole('button', { name: /All tickets/ }));
    const sheet = await dialog('Views');
    await user.click(within(sheet).getByRole('link', { name: /Unassigned/ }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Unassigned/ })).toBeVisible();
  });

  it('applies a filter only on "Show tickets", then shows it as a removable chip', async () => {
    const { user } = await renderPhone();
    await screen.findByRole('link', { name: /HD-1042/ });
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    const sheet = await dialog('Filter and sort');
    await user.click(within(sheet).getByRole('button', { name: /^Priority/ }));
    await user.click(await screen.findByRole('button', { name: 'Urgent' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(
      screen.queryByRole('button', { name: /remove.*Urgent|Urgent.*remove/i }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show tickets' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Filter (1)' })).toBeVisible();
  });

  it('opens the filter sheet for a ?intent=filters link', async () => {
    await renderPhone({ entry: '/tickets?view=all&intent=filters' });

    expect(await dialog('Filter and sort')).toBeVisible();
  });

  it('names the written-to address beside the other filters of its row', async () => {
    const { user } = await renderPhone({
      entry: '/tickets?view=all&custom=1&imported=1&to=billing@acme.test',
    });
    await screen.findByRole('button', { name: 'Filter (2)' });
    await user.click(screen.getByRole('button', { name: 'Filter (2)' }));
    const sheet = await dialog('Filter and sort');

    expect(within(sheet).getByRole('button', { name: /^SLA, mailbox, source/ })).toHaveTextContent(
      /Imported.*billing@acme\.test/,
    );
  });

  it('offers a new view and each view’s own menu in the views sheet', async () => {
    const { user } = await renderPhone();
    await user.click(await screen.findByRole('button', { name: /All tickets/ }));
    const sheet = await dialog('Views');

    expect(await within(sheet).findByRole('link', { name: 'New view' })).toBeVisible();
    await user.click(within(sheet).getAllByRole('button', { name: /actions/i })[0] as HTMLElement);
    expect(await screen.findByRole('menuitem', { name: /Rename/ })).toBeVisible();
  });

  it('selects tickets from the ⋯ menu, and ✕ puts the selection away', async () => {
    const { user } = await renderPhone();
    await screen.findByRole('link', { name: /HD-1042/ });
    await user.click(screen.getByRole('button', { name: 'List options' }));
    await user.click(await screen.findByRole('button', { name: 'Select tickets' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Select HD-1042' }));

    expect(await screen.findByRole('toolbar', { name: 'Bulk actions' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Stop selecting' }));

    expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).not.toBeInTheDocument();
  });

  it('shows a search it arrived with as a line that can be removed', async () => {
    const { user } = await renderPhone({ entry: '/tickets?view=all&q=invoice' });
    await user.click(await screen.findByRole('button', { name: /invoice/ }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /invoice/ })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('link', { name: /HD-1042/ })).toBeVisible();
  });
});

describe('a ticket below 600 px', () => {
  it('has a two-line header, Back to the view, and Reply and Note', async () => {
    const { user } = await openTicket();

    expect(screen.getByRole('button', { name: /^Reply to/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Note' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Back to All tickets' }));

    expect(await screen.findByRole('link', { name: /HD-1042/ })).toBeVisible();
  });

  it('goes back to the page it was opened from, when the entry says so', async () => {
    const { user } = await renderPhone({
      entry: { pathname: `/tickets/${MOCK_TICKET_REFUND}`, state: { returnTo: '/notifications' } },
    });
    // The loading screen has a Back of its own, which the ticket's replaces.
    await screen.findByRole('region', { name: 'Ticket header' });
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeVisible();
  });

  it('saves a priority chosen in the details sheet at once', async () => {
    const { user } = await openTicket();
    await user.click(screen.getByRole('button', { name: /Details/ }));
    const sheet = await dialog('Details');
    await user.click(within(sheet).getByRole('button', { name: /^Priority/ }));
    await user.click(await screen.findByRole('button', { name: 'Low' }));

    const saved = await dialog('Details');
    expect(await within(saved).findByRole('button', { name: /^Priority.*Low/ })).toBeVisible();
  });

  it('opens a part of the details inside the sheet, and comes back from it', async () => {
    const { user } = await openTicket();
    await user.click(screen.getByRole('button', { name: /Details/ }));
    await user.click(
      within(await dialog('Details')).getByRole('button', { name: /^Participants/ }),
    );

    const part = await dialog('Participants');
    await user.click(within(part).getByRole('button', { name: 'Back' }));

    expect(await dialog('Details')).toBeVisible();
  });

  it('lets a viewer read the details and offers nothing to write with', async () => {
    const { user } = await openTicket({ role: 'viewer' });

    expect(screen.queryByRole('button', { name: /^Reply/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Note' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Details/ }));
    const sheet = await dialog('Details');

    expect(within(sheet).getByRole('button', { name: /^Priority/ })).toBeDisabled();
  });

  it('keeps the draft when the writing screen is closed, and restores it', async () => {
    const { user } = await openTicket();
    await user.click(screen.getByRole('button', { name: /^Reply to/ }));
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Half a thought');
    await user.click(screen.getByRole('button', { name: 'Close and keep the draft' }));

    await user.click(await screen.findByRole('button', { name: 'Draft: Half a thought' }));

    expect(await screen.findByRole('textbox', { name: 'Message' })).toHaveValue('Half a thought');
  });

  it('closes the writing screen on Send and shows the message in the thread', async () => {
    const { user } = await openTicket();
    await user.click(screen.getByRole('button', { name: /^Reply to/ }));
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'It is on its way.');
    await user.click(screen.getByRole('button', { name: /^Send/ }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('It is on its way.')).toBeVisible();
  });

  it('opens the writing screen on a note from Note', async () => {
    const { user } = await openTicket();
    await user.click(screen.getByRole('button', { name: 'Note' }));

    expect(await screen.findByRole('button', { name: 'Internal note' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('runs an action of the ⋯ sheet once the sheet has closed', async () => {
    const { user } = await openTicket();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const sheet = await dialog('More actions');
    await user.click(within(sheet).getByRole('button', { name: /Merge/ }));

    expect(await dialog(/Merge/)).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'More actions' })).not.toBeInTheDocument();
  });
});

describe('a ticket’s other states below 600 px', () => {
  it('opens the close gate from the details sheet, which stays usable after it', async () => {
    const { user } = await openTicket({
      arrange: async ({ ticketing }) => {
        const { fields } = await ticketing.customFields('brand', 'ticket');
        const renewsOn = fields.find((field) => field.label === 'Renews on');
        await ticketing.updateCustomField('brand', renewsOn?.id ?? '', {
          requiredToClose: true,
          force: false,
        });
      },
    });
    await user.click(screen.getByRole('button', { name: /Details/ }));
    await user.click(within(await dialog('Details')).getByRole('button', { name: /^Status/ }));
    await user.click(await screen.findByRole('button', { name: /^Closed.*Renews on/ }));

    const gate = await dialog('Fill in before closing');
    await user.click(within(gate).getByRole('button', { name: 'Cancel' }));
    const sheet = await dialog('Details');
    await user.click(within(sheet).getByRole('button', { name: /^Priority/ }));

    expect(await dialog('Priority')).toBeVisible();
  });

  it('offers nothing to write with on a merged ticket', async () => {
    await renderPhone({
      entry: `/tickets/${MOCK_TICKET_REFUND}?view=all`,
      arrange: async ({ tickets }) => {
        const { tickets: rows } = await tickets.list('brand', {
          sort: 'updatedAt',
          direction: 'desc',
          limit: 50,
        });
        const primary = rows.find((row) => row.id !== MOCK_TICKET_REFUND);
        await tickets.merge('brand', MOCK_TICKET_REFUND, { primaryTicketId: primary?.id ?? '' });
      },
    });
    await screen.findByRole('button', { name: /Unmerge/ });

    expect(screen.queryByRole('button', { name: /^Reply/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Note' })).not.toBeInTheDocument();
  });

  it('wakes or re-snoozes a snoozed ticket', async () => {
    const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const { user } = await renderPhone({
      entry: `/tickets/${MOCK_TICKET_REFUND}?view=all`,
      arrange: async ({ tickets }) => {
        await tickets.update('brand', MOCK_TICKET_REFUND, { snoozedUntil: until });
      },
    });
    const wake = await screen.findByRole('button', { name: /Wake/ });
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(within(await dialog('More actions')).getByRole('button', { name: 'Snooze' }));

    expect(await screen.findByRole('menuitem', { name: /In 1 hour/ })).toBeVisible();
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Close' }));
    await user.click(wake);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Wake/ })).not.toBeInTheDocument();
    });
  });
});

describe('a reply that does not go, below 600 px', () => {
  it('says a refused reply was not sent and is kept, with the writing screen closed', async () => {
    const { user } = await renderPhone({
      entry: `/tickets/${MOCK_TICKET_THREE_EMAILS}?view=all`,
      arrange: async ({ tickets }) => {
        vi.spyOn(tickets, 'reply').mockRejectedValue(new ReplyTargetError('gone'));
      },
    });
    const replies = await screen.findAllByRole('button', {
      name: 'Reply to Mona Khalil’s message',
    });
    await user.click(replies[0] as HTMLElement);
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'On its way.');
    await user.click(screen.getByRole('button', { name: /^Send/ }));

    expect(
      await screen.findByText('Not sent. Your text is kept in the draft.'),
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Draft: On its way.' })).toBeVisible();
  });

  it('leaves a failed send in the thread with Retry', async () => {
    const { user } = await openTicket({
      arrange: async ({ tickets }) => {
        vi.spyOn(tickets, 'reply').mockRejectedValue(new Error('offline'));
      },
    });
    await user.click(screen.getByRole('button', { name: /^Reply to/ }));
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Try this.');
    await user.click(screen.getByRole('button', { name: /^Send/ }));

    expect((await screen.findAllByRole('button', { name: /Retry/ }))[0]).toBeVisible();
  });
});

describe('opening a ticket below 600 px', () => {
  it('draws Back with the focus on it while the ticket loads', async () => {
    await renderPhone({
      entry: `/tickets/${MOCK_TICKET_REFUND}`,
      arrange: async ({ tickets }) => {
        vi.spyOn(tickets, 'ticket').mockReturnValue(new Promise(() => {}));
      },
    });

    const back = await screen.findByRole('button', { name: 'Back to All tickets' });
    await waitFor(() => {
      expect(back).toHaveFocus();
    });
  });

  it('keeps the focus on Back once the ticket is drawn', async () => {
    await openTicket();

    expect(screen.getByRole('button', { name: 'Back to All tickets' })).toHaveFocus();
  });

  it('draws Back on a ticket that cannot be loaded', async () => {
    await renderPhone({
      entry: `/tickets/${MOCK_TICKET_REFUND}`,
      arrange: async ({ tickets }) => {
        vi.spyOn(tickets, 'ticket').mockRejectedValue(new Error('gone'));
      },
    });

    expect(await screen.findByRole('button', { name: 'Back to All tickets' })).toBeVisible();
  });

  it('opens no filter sheet before the view it filters is loaded', async () => {
    const { user } = await renderPhone({
      entry: '/tickets?view=0192c3f0-0000-7000-8000-000000000000',
      arrange: async ({ tickets }) => {
        vi.spyOn(tickets, 'views').mockReturnValue(new Promise(() => {}));
      },
    });

    await user.click(await screen.findByRole('button', { name: /^Filter/ }));

    expect(screen.queryByRole('button', { name: 'Show tickets' })).toBeNull();
  });
});
