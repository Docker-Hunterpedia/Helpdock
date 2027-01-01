import type { Attachment } from '@helpdock/schemas';
import { act, screen, waitFor, within } from '@testing-library/react';
import { type NavigateFunction, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../app/routes.tsx';
import { MockEmailApi } from '../../email/mock-api.js';
import { MockAttachmentUploader } from '../../media/mock-uploader.js';
import { MetaError } from '../../meta/api.js';
import { MOCK_TICKET_WHATSAPP } from '../../meta/mock-conversations.js';
import { MockRealtimeClient } from '../../realtime/mock-client.js';
import { renderApp } from '../../test/render.tsx';
import { signedInMockApis } from '../../test/signed-in.js';
import { ReplyTargetError } from '../../tickets/api.js';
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
  start: string,
  {
    tickets = new MockTicketsApi(),
    uploader = new MockAttachmentUploader(),
    emailApi = new MockEmailApi(),
  } = {},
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
      emailApi,
      uploader,
      initialEntries: [`/tickets/${start}?view=all`],
    },
  );
  await screen.findByRole('list', { name: 'Conversation' });

  return { ...rendered, tickets };
};

const composer = (): HTMLElement => screen.getByRole('form', { name: 'Reply or internal note' });
const message = (): HTMLElement => within(composer()).getByRole('textbox', { name: 'Message' });

type User = Awaited<ReturnType<typeof open>>['user'];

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

/** A reply call the test refuses when it likes. */
const refusable = () => {
  const tickets = new MockTicketsApi();
  let refuse: (error: Error) => void = () => undefined;
  vi.spyOn(tickets, 'reply').mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
  );

  return {
    tickets,
    refuse: async (error: Error): Promise<void> => {
      await act(async () => {
        refuse(error);
      });
    },
  };
};

const windowClosed = (): Error =>
  new MetaError('reply-window-closed', {
    platform: 'whatsapp',
    anchorAt: '2026-09-30T09:00:00.000Z',
    closedAt: '2026-10-01T09:00:00.000Z',
  });

const notSent = (reference: string): RegExp =>
  new RegExp(`Your reply on \\W?${reference}\\W? was not sent\\. It is waiting in that ticket\\.`);

const openEmailDetails = async (user: User): Promise<HTMLElement> => {
  await user.click(within(composer()).getByRole('button', { name: /^To / }));

  return within(composer()).findByRole('combobox', { name: 'From' });
};

const answerSecondEmail = async (user: User): Promise<void> => {
  const [, second] = within(screen.getByRole('list', { name: 'Conversation' })).getAllByRole(
    'button',
    { name: 'Reply to Mona Khalil’s message' },
  );
  await user.click(second as HTMLElement);
};

describe('a send refused while the agent is on another ticket', () => {
  beforeEach(wideViewport);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('puts the reply back with the sender and next status picked for it', async () => {
    const { tickets, refuse } = refusable();
    const { user } = await open(MOCK_TICKET_THREE_EMAILS, { tickets });
    await answerSecondEmail(user);
    await user.type(message(), 'Come back whole');
    await user.click(await openEmailDetails(user));
    await user.click(screen.getAllByRole('option').at(-1) as HTMLElement);
    const sender = within(composer()).getByRole('combobox', { name: 'From' }).textContent;
    await user.click(within(composer()).getByRole('combobox', { name: 'Then set status' }));
    const option = screen.getAllByRole('option')[1] as HTMLElement;
    const status = option.textContent ?? '';
    await user.click(option);
    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await goTo(MOCK_TICKET_REFUND);
    await refuse(new ReplyTargetError('gone'));
    await goTo(MOCK_TICKET_THREE_EMAILS);

    expect(message()).toHaveValue('Come back whole');
    expect(within(composer()).getByRole('combobox', { name: 'Then set status' })).toHaveTextContent(
      status,
    );
    expect((await openEmailDetails(user)).textContent).toBe(sender);
  });

  it.each([
    ['the answered email is gone', () => new ReplyTargetError('gone'), true],
    ['the reply window closed', windowClosed, false],
    ['the request failed', () => new Error('offline'), false],
  ] as const)('says so, naming the ticket, when %s', async (_why, error, answering) => {
    const ticket = answering ? MOCK_TICKET_THREE_EMAILS : MOCK_TICKET_WHATSAPP;
    const { tickets, refuse } = refusable();
    const { user } = await open(ticket, { tickets });
    if (answering) {
      await answerSecondEmail(user);
    }
    await user.type(message(), 'Hello');
    await user.click(within(composer()).getByRole('button', { name: /^Send (email|reply)$/ }));

    await goTo(MOCK_TICKET_REFUND);
    await refuse(error());

    expect(
      await screen.findByText(notSent(answering ? 'HD-1001' : '[A-Z]+-\\d+')),
    ).toBeInTheDocument();
  });

  it('stays quiet about a closed window while the composer is on screen', async () => {
    const { tickets, refuse } = refusable();
    const { user } = await open(MOCK_TICKET_WHATSAPP, { tickets });
    await user.type(message(), 'Hello');
    await user.click(within(composer()).getByRole('button', { name: 'Send reply' }));

    await refuse(windowClosed());

    expect(screen.queryByText(/It is waiting in that ticket/)).not.toBeInTheDocument();
  });
});

describe('what changed while the agent was away', () => {
  beforeEach(wideViewport);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('drops a picked sender that is no longer offered, on screen and in the send', async () => {
    const emailApi = new MockEmailApi();
    const real = emailApi.ticketEmail.bind(emailApi);
    let removed = '';
    vi.spyOn(emailApi, 'ticketEmail').mockImplementation(async (...args) => {
      const context = await real(...args);

      return { ...context, senders: context.senders.filter((sender) => sender.key !== removed) };
    });
    const tickets = new MockTicketsApi();
    const reply = vi.spyOn(tickets, 'reply');
    const { user, queryClient } = await open(MOCK_TICKET_REFUND, { tickets, emailApi });
    const context = await real('brand', MOCK_TICKET_REFUND);
    const picked = context.senders.find((sender) => sender.key !== context.selectedKey);
    await user.type(message(), 'Hello');
    await user.click(await openEmailDetails(user));
    const options = screen.getAllByRole('option');
    const other = options.find((option) => option.getAttribute('aria-selected') === 'false');
    await user.click(other as HTMLElement);
    expect(within(composer()).getByRole('combobox', { name: 'From' })).toHaveTextContent(
      picked?.from.address ?? '',
    );

    removed = picked?.key ?? '';
    await goTo(MOCK_TICKET_SIGN_IN);
    await act(async () => {
      await queryClient.invalidateQueries();
    });
    await goTo(MOCK_TICKET_REFUND);
    await user.click(within(composer()).getByRole('button', { name: 'Send email' }));

    await waitFor(() => expect(reply).toHaveBeenCalled());
    expect(reply.mock.calls[0]?.[2]).toMatchObject({ emailFrom: context.selectedKey });
  });

  it('stages nothing for a saved reply whose /word was removed while it was filled in', async () => {
    const tickets = new MockTicketsApi();
    const real = tickets.renderMacro.bind(tickets);
    let finish: () => void = () => undefined;
    vi.spyOn(tickets, 'renderMacro').mockImplementation(
      (...args) =>
        new Promise((resolve) => {
          finish = () => {
            resolve(real(...args));
          };
        }),
    );
    const { user } = await open(MOCK_TICKET_REFUND, { tickets });
    await user.type(message(), '/dup');
    await user.click(await screen.findByRole('option', { name: /Close as duplicate/ }));

    await user.clear(message());
    await user.type(message(), 'Something else');
    await act(async () => {
      finish();
    });

    expect(
      screen.queryByRole('group', { name: 'Staged by macro Close as duplicate' }),
    ).not.toBeInTheDocument();
  });
});
