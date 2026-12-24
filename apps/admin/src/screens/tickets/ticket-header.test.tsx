import { screen, within } from '@testing-library/react';
import { Ban, Timer } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { LOCALE_STORAGE_KEY } from '../../app/preferences.js';
import { renderApp } from '../../test/render.tsx';
import { NOW, testTicket } from '../../tickets/fixtures.js';
import type { TicketAction } from './ticket-actions-menu.tsx';
import { type HeaderViewer, TicketHeader } from './ticket-header.tsx';

/**
 * The two things M1-09 changed in the header: the collision pill tells
 * "viewing" from "replying", and the ⋯ menu draws whatever entries it is
 * handed — which is the seam M1-11 and M1-12 add theirs through.
 */

const renderHeader = (viewers: readonly HeaderViewer[], actions: readonly TicketAction[] = []) =>
  renderApp(
    <TicketHeader
      ticket={testTicket()}
      departmentName="Billing"
      viewers={viewers}
      actions={actions}
      now={NOW}
      showDetailsButton={false}
      onShowDetails={() => {}}
    />,
  );

it.each(['en', 'ar'] as const)(
  'shows the original source number with a query-free, isolated source link in %s',
  (locale) => {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    renderApp(
      <TicketHeader
        ticket={{
          ...testTicket(),
          imported: {
            source: 'zendesk',
            number: '0039812',
            url: 'https://support.example/agent/tickets/39812?token=private#secret',
          },
        }}
        departmentName="Billing"
        viewers={[]}
        actions={[]}
        now={NOW}
        showDetailsButton={false}
        onShowDetails={() => {}}
      />,
    );
    const source = screen.getByRole('link', { name: /Zendesk.*0039812/ });
    expect(source).toHaveAttribute('href', 'https://support.example/agent/tickets/39812');
    expect(source).toHaveAttribute('target', '_blank');
    expect(source).toHaveAttribute('rel', 'noopener noreferrer');
  },
);

it('keeps provenance visible without making an unsafe source address clickable', () => {
  renderApp(
    <TicketHeader
      ticket={{
        ...testTicket(),
        imported: { source: 'file', number: 'old-42', url: 'javascript:alert(1)' },
      }}
      departmentName="Billing"
      viewers={[]}
      actions={[]}
      now={NOW}
      showDetailsButton={false}
      onShowDetails={() => {}}
    />,
  );
  expect(screen.getByText(/old-42/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /old-42/ })).not.toBeInTheDocument();
});

it('lets the subject take its own direction, whatever the page’s is', () => {
  renderHeader([]);

  expect(screen.getByRole('heading', { level: 2, name: 'Refund for order 42' })).toHaveAttribute(
    'dir',
    'auto',
  );
});

describe('the subject (M14-19)', () => {
  const long =
    'Refund not received after 10 days, order 8841 returned on the 2nd and confirmed by email on the 3rd';

  it('is one clamped line whose accessible name is the whole subject', () => {
    renderApp(
      <TicketHeader
        ticket={{ ...testTicket(), subject: long }}
        departmentName="Billing"
        viewers={[]}
        actions={[]}
        now={NOW}
        showDetailsButton={false}
        onShowDetails={() => {}}
      />,
    );

    const subject = screen.getByRole('heading', { level: 2, name: long });
    expect(subject).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
  });

  it('says nothing more on hover while the subject fits', async () => {
    const { user } = renderHeader([]);

    await user.hover(screen.getByRole('heading', { level: 2, name: 'Refund for order 42' }));

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows the whole subject in a tooltip on hover once it is cut off', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    const { user } = renderHeader([]);

    await user.hover(screen.getByRole('heading', { level: 2, name: 'Refund for order 42' }));

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Refund for order 42');
    vi.restoreAllMocks();
  });

  it('has no Macro button: macros are the composer’s and the palette’s', () => {
    renderHeader([]);

    expect(screen.queryByRole('button', { name: 'Macro' })).not.toBeInTheDocument();
  });
});

describe('the collision pill', () => {
  it('says somebody is replying when their composer has something in it', () => {
    renderHeader([{ name: 'Omar Nasser', activity: 'replying' }]);

    expect(screen.getByRole('status')).toHaveTextContent('Omar Nasser is replying');
  });

  it('counts the others behind the one replying', () => {
    renderHeader([
      { name: 'Omar Nasser', activity: 'replying' },
      { name: 'Yara Saleh', activity: 'viewing' },
    ]);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Omar Nasser is replying · 1 more viewing',
    );
  });

  it('says viewing when nobody is writing', () => {
    renderHeader([{ name: 'Yara Saleh', activity: 'viewing' }]);

    expect(screen.getByRole('status')).toHaveTextContent('Yara Saleh is viewing');
  });

  it('draws nothing when nobody else is here', () => {
    renderHeader([]);

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the ⋯ menu', () => {
  it('is disabled when there is nothing to offer', () => {
    renderHeader([]);

    expect(screen.getByRole('button', { name: 'More actions' })).toBeDisabled();
  });

  it('draws the entries it is given, in order, and runs the one chosen', async () => {
    const logTime = vi.fn();
    const { user } = renderHeader(
      [],
      [
        { id: 'log', label: 'Log time…', icon: Timer, onSelect: logTime },
        {
          id: 'spam',
          label: 'Mark as spam',
          icon: Ban,
          tone: 'danger',
          dividerBefore: true,
          onSelect: () => {},
        },
      ],
    );

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu', { name: 'Ticket actions' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Log time…', 'Mark as spam']);
    expect(within(menu).getByRole('separator')).toBeInTheDocument();

    await user.click(within(menu).getByRole('menuitem', { name: 'Log time…' }));
    expect(logTime).toHaveBeenCalledOnce();
  });
});

describe('the pinned field (M14-16)', () => {
  const severity = {
    id: 'f-severity',
    target: 'ticket' as const,
    key: 'severity',
    label: 'Severity',
    labelAr: 'الخطورة',
    type: 'select' as const,
    options: ['Sev 1', 'Sev 2'],
    optionCodes: {},
    required: false,
    agentVisible: true,
    requiredToClose: false,
    pinned: true,
    sortOrder: 0,
  };

  const renderPinned = (custom: Record<string, unknown>) =>
    renderApp(
      <TicketHeader
        ticket={testTicket({ custom })}
        departmentName="Billing"
        viewers={[]}
        actions={[]}
        now={NOW}
        showDetailsButton={false}
        pinnedField={severity}
        onShowDetails={() => {}}
      />,
    );

  it('shows the value as a chip beside the priority, named for a screen reader', () => {
    renderPinned({ severity: 'Sev 1' });

    expect(screen.getByText('Sev 1')).toBeInTheDocument();
    expect(screen.getByText('Severity:')).toBeInTheDocument();
  });

  it('draws nothing for a ticket that has no value, or one that is not text', () => {
    renderPinned({ severity: null, other: 'Sev 1' });

    expect(screen.queryByText('Sev 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Severity:')).not.toBeInTheDocument();
  });
});

describe('the list toggle (M14-30)', () => {
  const renderToggle = (hidden: boolean, onToggle = vi.fn()) => {
    const rendered = renderApp(
      <TicketHeader
        ticket={testTicket()}
        departmentName="Billing"
        viewers={[]}
        actions={[]}
        now={NOW}
        showDetailsButton={false}
        onShowDetails={() => {}}
        listToggle={{ hidden, buttonRef: { current: null }, onToggle }}
      />,
    );
    return { ...rendered, onToggle };
  };

  it('is named for what it does and pressed while the list is hidden', () => {
    const shown = renderToggle(false);
    expect(screen.getByRole('button', { name: 'Hide the ticket list' })).not.toHaveAttribute(
      'aria-pressed',
    );
    shown.unmount();

    renderToggle(true);
    expect(screen.getByRole('button', { name: 'Show the ticket list' })).not.toHaveAttribute(
      'aria-pressed',
    );
  });

  it('asks the page to toggle when pressed', async () => {
    const { user, onToggle } = renderToggle(false);

    await user.click(screen.getByRole('button', { name: 'Hide the ticket list' }));

    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('is absent without a toggle, as below 1024 px', () => {
    renderHeader([]);

    expect(screen.queryByRole('button', { name: /the ticket list/ })).not.toBeInTheDocument();
  });

  it('is named in Arabic', () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ar');
    renderToggle(false);

    const button = screen.getByRole('button', { name: 'إخفاء قائمة التذاكر' });
    expect(button.querySelector('svg')).toHaveClass('mirror-in-rtl');
  });
});
