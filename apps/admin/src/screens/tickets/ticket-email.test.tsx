import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../app/routes.tsx';
import { MOCK_UNDELIVERED_MESSAGE, MockEmailApi } from '../../email/mock-api.js';
import { renderApp } from '../../test/render.tsx';
import { signedInMockApis } from '../../test/signed-in.js';
import { MOCK_TICKET_REFUND, MOCK_TICKET_SIGN_IN, MockTicketsApi } from '../../tickets/mock-api.js';

/**
 * The ticket view's email half (artboard `AdminTicketEmail`, M2-05): the
 * composer's From, To, Cc and signature on a ticket that answers by email,
 * the sender a reply is sent as, and "Not delivered · Retry" in the thread.
 */

const wideViewport = (): void => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
};

const open = async (
  ticketId: string,
  emailApi = new MockEmailApi(),
  ticketsApi?: MockTicketsApi,
) => {
  const apis = await signedInMockApis();
  const tickets = ticketsApi ?? (apis.tickets as MockTicketsApi);
  const rendered = renderApp(<AppRoutes />, {
    authApi: apis.auth,
    staffApi: apis.staff,
    contactsApi: apis.contacts,
    ticketingApi: apis.ticketing,
    ticketsApi: tickets,
    emailApi,
    initialEntries: [`/tickets/${ticketId}?view=all`],
  });
  await screen.findByRole('region', { name: 'Ticket list' });
  return { ...rendered, tickets, emailApi };
};

const composer = (): HTMLElement => screen.getByRole('form', { name: 'Reply or internal note' });

/** M14-19: the recipients are behind the summary line until it is opened. */
const summary = (): Promise<HTMLElement> =>
  within(composer()).findByRole('button', { name: /^To Mona Khalil/ });

describe('the composer on an email ticket', () => {
  beforeEach(wideViewport);
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says the status stays as it is when nothing is chosen, not a blank box', async () => {
    await open(MOCK_TICKET_REFUND);

    expect(within(composer()).getByRole('combobox', { name: 'Then set status' })).toHaveTextContent(
      'Leave the status',
    );
  });

  it('is one line until it is opened, then shows From, To, Cc and the signature', async () => {
    const { user } = await open(MOCK_TICKET_REFUND);

    const line = await summary();
    expect(line).toHaveTextContent('To Mona Khalil · from billing@helpdock.io');
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(within(composer()).queryByRole('combobox', { name: 'From' })).not.toBeInTheDocument();
    expect(within(composer()).queryByText('Signature · added when sent')).not.toBeInTheDocument();

    await user.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(within(composer()).getByRole('combobox', { name: 'From' })).toBeVisible();
    expect(within(composer()).getByText('Signature · added when sent')).toBeVisible();

    await user.click(line);
    expect(within(composer()).queryByRole('combobox', { name: 'From' })).not.toBeInTheDocument();
  });

  it('caps the composer at 45 % of the ticket column and scrolls inside it', async () => {
    await open(MOCK_TICKET_REFUND);
    await summary();

    const scroller = composer().parentElement;
    expect(scroller).toHaveStyle({ maxHeight: '45cqh', overflowY: 'auto' });
  });

  it('stays open when a send fails, with the text kept in the thread to retry', async () => {
    const tickets = new MockTicketsApi();
    vi.spyOn(tickets, 'reply').mockRejectedValue(new Error('offline'));
    const { user } = await open(MOCK_TICKET_REFUND, new MockEmailApi(), tickets);

    const line = await summary();
    await user.click(line);
    await user.type(within(composer()).getByRole('textbox', { name: 'Message' }), 'On its way.');
    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await screen.findAllByText(/not sent/i);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(screen.getByRole('list', { name: 'Conversation' })).getByText('On its way.'),
    ).toBeVisible();
  });

  it('keeps the recipients open, with the reason, when the brand has no sender', async () => {
    const email = new MockEmailApi();
    const real = await email.ticketEmail('brand', MOCK_TICKET_REFUND);
    vi.spyOn(email, 'ticketEmail').mockResolvedValue({ ...real, senders: [], selectedKey: null });
    await open(MOCK_TICKET_REFUND, email);

    expect(await within(composer()).findByText(/No sender is set up for this brand/)).toBeVisible();
    expect(within(composer()).getByText('Signature · added when sent')).toBeVisible();
    expect(
      within(composer()).queryByRole('button', { name: /^To Mona Khalil/ }),
    ).not.toBeInTheDocument();
  });

  it('goes back to one line after a reply was sent', async () => {
    const { user } = await open(MOCK_TICKET_REFUND);

    const line = await summary();
    await user.click(line);
    await user.type(within(composer()).getByRole('textbox', { name: 'Message' }), 'On its way.');
    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await screen.findByText('Reply sent');
    await waitFor(() => {
      expect(line).toHaveAttribute('aria-expanded', 'false');
    });
  });

  it("goes out from the department's sender, to the contact, with the signature it will carry", async () => {
    const { user } = await open(MOCK_TICKET_REFUND);

    await user.click(await summary());
    const form = composer();
    expect(await within(form).findByRole('combobox', { name: 'From' })).toHaveTextContent(
      'Helpdock Billing <billing@helpdock.io>',
    );
    expect(within(form).getByText('mona@example.com')).toBeVisible();
    expect(within(form).getByText('Billing team · Helpdock')).toBeVisible();
    expect(within(form).getByRole('link', { name: 'Edit' })).toHaveAttribute(
      'href',
      '/settings/account/signature',
    );
    expect(within(form).getByRole('button', { name: 'Send email' })).toBeVisible();
  });

  it('sends the reply as the sender chosen in From', async () => {
    const tickets = new MockTicketsApi();
    const reply = vi.spyOn(tickets, 'reply');
    const { user } = await open(MOCK_TICKET_REFUND, new MockEmailApi(), tickets);

    await user.click(await summary());
    await user.click(await within(composer()).findByRole('combobox', { name: 'From' }));
    await user.click(await screen.findByRole('option', { name: /support@helpdock\.io/ }));
    await user.type(within(composer()).getByRole('textbox', { name: 'Message' }), 'On its way.');
    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await waitFor(() => {
      expect(reply).toHaveBeenCalledWith(
        expect.any(String),
        MOCK_TICKET_REFUND,
        expect.objectContaining({ kind: 'public', emailFrom: 'default' }),
      );
    });
  });

  it('copies somebody in from the Cc line and takes them out again', async () => {
    const { user } = await open(MOCK_TICKET_REFUND);

    await user.click(await summary());
    const add = await within(composer()).findByRole('textbox', { name: 'Add Cc' });
    await user.type(add, 'finance@example.com{Enter}');
    expect(await screen.findByText('finance@example.com added as a CC.')).toBeVisible();

    await user.click(
      await within(composer()).findByRole('button', { name: 'Remove finance@example.com' }),
    );
    expect(await screen.findByText('finance@example.com removed.')).toBeVisible();
  });

  it('leaves a note as it was: no From, no recipients', async () => {
    const { user } = await open(MOCK_TICKET_REFUND);

    await user.click(await summary());
    await within(composer()).findByRole('combobox', { name: 'From' });
    await user.click(within(composer()).getByRole('button', { name: 'Internal note' }));

    expect(within(composer()).queryByRole('combobox', { name: 'From' })).not.toBeInTheDocument();
    expect(within(composer()).queryByText('Signature · added when sent')).not.toBeInTheDocument();
    expect(
      within(composer()).queryByRole('button', { name: /^To Mona Khalil/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps a chat ticket out of email mode', async () => {
    await open(MOCK_TICKET_SIGN_IN);
    await screen.findByRole('heading', { name: /Cannot sign in/ });

    expect(within(composer()).queryByRole('combobox', { name: 'From' })).not.toBeInTheDocument();
    expect(within(composer()).getByRole('button', { name: 'Send reply' })).toBeVisible();
  });
});

describe('a reply that was not delivered', () => {
  beforeEach(wideViewport);
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says so under the reply, with the relay’s words, and retries it', async () => {
    const email = new MockEmailApi();
    const retry = vi.spyOn(email, 'retryMessage');
    const { user } = await open(MOCK_TICKET_REFUND, email);

    const thread = screen.getByRole('list', { name: 'Conversation' });
    const state = await within(thread).findByText('Not delivered');
    expect(state.parentElement).toHaveTextContent('mailbox full');
    expect(state.parentElement).toHaveTextContent('after 5 attempts');

    await user.click(within(thread).getByRole('button', { name: 'Retry sending this email' }));

    expect(await screen.findByText('Sent back to the queue.')).toBeVisible();
    expect(retry).toHaveBeenCalledWith(
      expect.any(String),
      MOCK_TICKET_REFUND,
      MOCK_UNDELIVERED_MESSAGE,
    );
    await waitFor(() => {
      expect(within(thread).queryByText('Not delivered')).not.toBeInTheDocument();
    });
  });

  it('says when a retry did not work', async () => {
    class Refusing extends MockEmailApi {
      override retryMessage(): Promise<void> {
        return Promise.reject(new Error('down'));
      }
    }
    const { user } = await open(MOCK_TICKET_REFUND, new Refusing());
    const thread = screen.getByRole('list', { name: 'Conversation' });

    await within(thread).findByText('Not delivered');
    await user.click(within(thread).getByRole('button', { name: 'Retry sending this email' }));

    expect(await screen.findByText('That did not work. Try again.')).toBeVisible();
  });
});
