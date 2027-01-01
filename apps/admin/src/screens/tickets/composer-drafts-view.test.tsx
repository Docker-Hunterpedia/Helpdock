import type { Attachment } from '@helpdock/schemas';
import { act, screen, waitFor, within } from '@testing-library/react';
import { type NavigateFunction, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../app/routes.tsx';
import { MockEmailApi } from '../../email/mock-api.js';
import { MockAttachmentUploader } from '../../media/mock-uploader.js';
import { MockRealtimeClient } from '../../realtime/mock-client.js';
import { renderApp } from '../../test/render.tsx';
import { signedInMockApis } from '../../test/signed-in.js';
import {
  MOCK_TICKET_REFUND,
  MOCK_TICKET_SIGN_IN,
  MOCK_TICKET_THREE_EMAILS,
  MockTicketsApi,
} from '../../tickets/mock-api.js';

/**
 * Leaving a ticket and coming back to it: the composer is as it was, whole, and
 * nothing of it shows anywhere else.
 */

const wideViewport = (): void => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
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
  start: string,
  { tickets = new MockTicketsApi(), uploader = new MockAttachmentUploader() } = {},
) => {
  const apis = await signedInMockApis();
  const rendered = renderApp(
    <>
      <AppRoutes />
      <Navigator />
    </>,
    {
      authApi: apis.auth,
      staffApi: apis.staff,
      contactsApi: apis.contacts,
      ticketingApi: apis.ticketing,
      ticketsApi: tickets,
      emailApi: new MockEmailApi(),
      uploader,
      initialEntries: [`/tickets/${start}?view=all`],
    },
  );
  await screen.findByRole('list', { name: 'Conversation' });

  return { ...rendered, tickets };
};

const composer = (): HTMLElement => screen.getByRole('form', { name: 'Reply or internal note' });
const message = (): HTMLElement => within(composer()).getByRole('textbox', { name: 'Message' });

/** As a click on a notification does it: the keyed ticket view remounts. */
let navigate: NavigateFunction;

function Navigator(): null {
  navigate = useNavigate();

  return null;
}

const goTo = async (ticketId: string): Promise<void> => {
  await act(async () => {
    navigate(`/tickets/${ticketId}?view=all`);
  });
  await screen.findByRole('list', { name: 'Conversation' });
};

describe('a draft while the agent is on another ticket', () => {
  beforeEach(wideViewport);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('brings a note back as a note, and says "replying" only on its own ticket', async () => {
    const announce = vi.spyOn(MockRealtimeClient.prototype, 'announceViewing');
    const { user } = await open(MOCK_TICKET_REFUND);
    await user.click(within(composer()).getByRole('button', { name: 'Internal note' }));
    await user.type(message(), 'Ask billing first');

    announce.mockClear();
    await goTo(MOCK_TICKET_SIGN_IN);

    expect(message()).toHaveValue('');
    expect(within(composer()).getByRole('button', { name: 'Reply' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(announce).toHaveBeenCalledWith(MOCK_TICKET_SIGN_IN, 'viewing');
    expect(announce).not.toHaveBeenCalledWith(MOCK_TICKET_SIGN_IN, 'replying');

    announce.mockClear();
    await goTo(MOCK_TICKET_REFUND);

    expect(message()).toHaveValue('Ask billing first');
    expect(within(composer()).getByRole('button', { name: 'Internal note' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(announce).toHaveBeenCalledWith(MOCK_TICKET_REFUND, 'replying');
  });

  it('sends as the agent left it: sender, email answered, files and next status', async () => {
    const tickets = new MockTicketsApi();
    const reply = vi.spyOn(tickets, 'reply');
    const { user } = await open(MOCK_TICKET_THREE_EMAILS, { tickets });
    const thread = screen.getByRole('list', { name: 'Conversation' });
    const [, second] = within(thread).getAllByRole('button', {
      name: 'Reply to Mona Khalil’s message',
    });
    await user.click(second as HTMLElement);
    await user.type(message(), 'Invoice attached.');
    await user.click(within(composer()).getByRole('button', { name: /^To / }));
    await user.click(await within(composer()).findByRole('combobox', { name: 'From' }));
    const senders = screen.getAllByRole('option');
    await user.click(senders.at(-1) as HTMLElement);
    const chosen = within(composer()).getByRole('combobox', { name: 'From' }).textContent ?? '';
    await user.upload(
      within(composer()).getByLabelText('Choose files to attach'),
      new File(['x'], 'invoice.pdf', { type: 'application/pdf' }),
    );
    await within(composer()).findByText('invoice.pdf');
    await user.click(within(composer()).getByRole('combobox', { name: 'Then set status' }));
    const status = screen.getAllByRole('option')[1] as HTMLElement;
    const statusName = status.textContent ?? '';
    await user.click(status);

    await goTo(MOCK_TICKET_REFUND);
    expect(within(composer()).queryByText('invoice.pdf')).not.toBeInTheDocument();
    await goTo(MOCK_TICKET_THREE_EMAILS);

    expect(within(composer()).getByText('invoice.pdf')).toBeInTheDocument();
    expect(
      within(composer()).getByRole('group', { name: 'Replying to one email' }),
    ).toBeInTheDocument();
    expect(within(composer()).getByRole('combobox', { name: 'Then set status' })).toHaveTextContent(
      statusName,
    );
    await user.click(within(composer()).getByRole('button', { name: /^To / }));
    expect(within(composer()).getByRole('combobox', { name: 'From' }).textContent).toBe(chosen);

    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await waitFor(() => expect(reply).toHaveBeenCalled());
    expect(reply.mock.calls[0]?.[2]).toMatchObject({
      kind: 'public',
      emailFrom: expect.any(String),
      replyToMessageId: expect.any(String),
      attachmentIds: [expect.any(String)],
    });
  });

  it('keeps a removed Cc removed', async () => {
    const { user } = await open(MOCK_TICKET_REFUND);
    await user.type(message(), 'Hello');
    await user.click(within(composer()).getByRole('button', { name: /^To / }));
    await user.type(
      await within(composer()).findByRole('textbox', { name: 'Add Cc' }),
      'finance@example.com{Enter}',
    );
    await user.click(
      await within(composer()).findByRole('button', { name: 'Remove finance@example.com' }),
    );

    await goTo(MOCK_TICKET_SIGN_IN);
    await goTo(MOCK_TICKET_REFUND);
    await user.click(within(composer()).getByRole('button', { name: /^To / }));

    expect(
      within(composer()).queryByRole('button', { name: 'Remove finance@example.com' }),
    ).not.toBeInTheDocument();
  });

  it('keeps a staged macro and its removed action', async () => {
    const { user } = await open(MOCK_TICKET_REFUND);
    await user.click(screen.getByRole('button', { name: 'Macros and canned' }));
    const picker = screen.getByRole('dialog', { name: 'Insert a macro or canned response' });
    await user.type(within(picker).getByRole('combobox', { name: /Search macros/ }), 'duplicate');
    await within(picker).findByText('Mona', { selector: 'bdi' });
    await user.click(within(picker).getByRole('button', { name: 'Apply macro' }));
    const staged = () => screen.getByRole('group', { name: 'Staged by macro Close as duplicate' });
    await user.click(within(staged()).getByRole('button', { name: /Remove: Tag − Bug/ }));

    await goTo(MOCK_TICKET_SIGN_IN);
    expect(
      screen.queryByRole('group', { name: 'Staged by macro Close as duplicate' }),
    ).not.toBeInTheDocument();
    await goTo(MOCK_TICKET_REFUND);

    expect(within(staged()).queryByText(/Tag − Bug/)).not.toBeInTheDocument();
  });

  it('puts a file that finishes uploading later on its own ticket', async () => {
    const uploader = new MockAttachmentUploader();
    const real = uploader.upload.bind(uploader);
    let finish: () => void = () => undefined;
    vi.spyOn(uploader, 'upload').mockImplementation(
      (input) =>
        new Promise<Attachment>((resolve) => {
          finish = () => {
            resolve(real(input));
          };
        }),
    );
    const { user } = await open(MOCK_TICKET_REFUND, { uploader });
    await user.type(message(), 'See the file');
    await user.upload(
      within(composer()).getByLabelText('Choose files to attach'),
      new File(['x'], 'late.pdf', { type: 'application/pdf' }),
    );

    await goTo(MOCK_TICKET_SIGN_IN);
    await act(async () => {
      finish();
    });
    expect(within(composer()).queryByText('late.pdf')).not.toBeInTheDocument();
    await goTo(MOCK_TICKET_REFUND);

    expect(await within(composer()).findByText('late.pdf')).toBeInTheDocument();
  });

  it('keeps the text of a send that fails after the agent left, ready to retry', async () => {
    const tickets = new MockTicketsApi();
    let fail: () => void = () => undefined;
    vi.spyOn(tickets, 'reply').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => {
            reject(new Error('offline'));
          };
        }),
    );
    const { user } = await open(MOCK_TICKET_REFUND, { tickets });
    await user.type(message(), 'Do not lose me');
    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await goTo(MOCK_TICKET_SIGN_IN);
    await act(async () => {
      fail();
    });
    await goTo(MOCK_TICKET_REFUND);

    const thread = screen.getByRole('list', { name: 'Conversation' });
    expect(within(thread).getByText('Do not lose me')).toBeInTheDocument();
    expect(within(thread).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
