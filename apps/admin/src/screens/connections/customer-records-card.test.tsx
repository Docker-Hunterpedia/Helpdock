import { screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LOCALE_STORAGE_KEY } from '../../app/preferences.js';
import { AuthError } from '../../auth/api.js';
import { MockConnectionsApi, type MockRecordsScenario } from '../../connections/mock-api.js';
import { renderApp } from '../../test/render.tsx';
import { CustomerRecordsCard, type RecordsSubject } from './customer-records-card.tsx';

const TICKET = {
  kind: 'ticket',
  id: 'ticket',
  departmentId: 'support',
  contactId: 'mona',
} as const;

const renderCard = (
  connectionsApi: MockConnectionsApi,
  { canFindByNumber = true }: { canFindByNumber?: boolean } = {},
) =>
  renderApp(
    <CustomerRecordsCard brandId="brand" subject={TICKET} canFindByNumber={canFindByNumber} />,
    { connectionsApi },
  );

const answering = (scenario: MockRecordsScenario) =>
  new MockConnectionsApi({ seeded: true, scenario });

const findByNumber = async (app: ReturnType<typeof renderCard>, number: string) => {
  await app.user.click(await screen.findByRole('button', { name: 'Find by order number' }));
  await app.user.type(screen.getByRole('textbox', { name: 'Order number' }), number);
  await app.user.click(screen.getByRole('button', { name: 'Search' }));
};

describe('CustomerRecordsCard', () => {
  it('draws nothing when no connection applies', async () => {
    const api = new MockConnectionsApi();
    const read = vi.spyOn(api, 'ticketRecords');

    renderCard(api);

    await vi.waitFor(() => expect(read.mock.settledResults[0]?.type).toBe('fulfilled'));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('lists the newest first, and opens a record in a new tab without an opener', async () => {
    renderCard(answering('ok'));

    const card = await screen.findByRole('region', { name: 'Orders' });
    const links = within(card).getAllByRole('link');

    expect(links.map((link) => link.textContent)).toEqual([
      'Order #2041 (opens in a new tab)',
      'Order #1987 (opens in a new tab)',
    ]);
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(card).getByText('3401 7725 90')).toBeInTheDocument();
  });

  it('labels our connectors’ fields in the reader’s language, and keeps other labels', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ar');

    renderCard(answering('ok'));

    expect(await screen.findByText('المنتجات')).toBeInTheDocument();
    expect(screen.getByText('الإجمالي')).toBeInTheDocument();
    // A carrier's name is the shop's word: it has no key.
    expect(screen.getByText('Aramex')).toBeInTheDocument();
    expect(screen.queryByText('Items')).not.toBeInTheDocument();
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  });

  it.each([
    ['woocommerce', 'طلب #2041'],
    ['custom', 'Order #2041'],
  ] as const)('names a record’s type from %s as “%s” in Arabic', async (kind, named) => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ar');
    const api = answering('ok');
    const answer = await api.ticketRecords('brand', 'ticket');
    vi.spyOn(api, 'ticketRecords').mockResolvedValue({
      ...answer,
      results: answer.results.map((result) => ({ ...result, kind })),
    });

    renderCard(api);

    const link = await screen.findByRole('link', { name: /#2041/ });
    expect(link.querySelector(':scope > bdi')).toHaveTextContent(named);
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  });

  it('says a failed look-up is not the same as no orders', async () => {
    renderCard(answering('down'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The system did not answer in time. This does not mean there are no orders.',
    );
    expect(screen.queryByText(/No orders found/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says so when the records cannot be read at all', async () => {
    renderCard(answering('fail'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This does not mean there are none.',
    );
  });

  it('warns before records found by an address nobody has proved', async () => {
    renderCard(answering('unverified'));

    expect(await screen.findByText(/has not proved that .?mona@example\.com/)).toHaveTextContent(
      'is theirs',
    );
  });

  it('does not offer a number look-up without the write permission', async () => {
    renderCard(answering('ok'), { canFindByNumber: false });

    await screen.findByRole('region', { name: 'Orders' });

    expect(screen.queryByRole('button', { name: 'Find by order number' })).not.toBeInTheDocument();
  });

  it('says plainly that a record opened by number is not this customer’s', async () => {
    const app = renderCard(answering('ok'));

    await findByNumber(app, '3000');

    await screen.findByRole('link', { name: /#3000/ });
    expect(screen.getByRole('listitem')).toHaveTextContent('Not matched to this customer');
    await app.user.click(screen.getByRole('button', { name: /Back to this customer/ }));
    expect(screen.queryByText(/Not matched to this customer/)).not.toBeInTheDocument();
  });

  it.each([
    ['ok', '429', /Too many look-ups by number/],
    ['anonymised', '2041', /This contact was anonymised/],
  ] as const)('%s: explains a refused look-up of %s', async (scenario, number, message) => {
    const app = renderCard(answering(scenario));

    await findByNumber(app, number);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('keeps a failed re-read from passing an old “none found” off as current', async () => {
    const api = answering('none');
    const app = renderCard(api);
    await screen.findByText(/No orders found for/, { selector: 'p' });

    vi.spyOn(api, 'ticketRecords').mockRejectedValue(new AuthError('unavailable', { status: 500 }));
    await app.user.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('may be out of date');
    expect(screen.queryByText(/No orders found/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('keeps the old records under the notice when a re-read fails', async () => {
    const api = answering('ok');
    const app = renderCard(api);
    await screen.findByRole('link', { name: /#2041/ });

    vi.spyOn(api, 'ticketRecords').mockRejectedValue(new AuthError('unavailable', { status: 500 }));
    await app.user.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('may be out of date');
    expect(screen.getByRole('link', { name: /#2041/ })).toBeInTheDocument();
  });

  it.each([403, 404])('drops what it had read when the re-read answers %i', async (status) => {
    const api = answering('ok');
    const app = renderCard(api);
    await screen.findByRole('link', { name: /#2041/ });

    vi.spyOn(api, 'ticketRecords').mockRejectedValue(new AuthError('unavailable', { status }));
    await app.user.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each([
    ['department', { departmentId: 'billing' }],
    ['contact', { contactId: 'sara' }],
  ])('reads again when the ticket’s %s changes', async (_name, change) => {
    const api = answering('ok');
    const read = vi.spyOn(api, 'ticketRecords');
    function Ticket() {
      const [subject, setSubject] = useState<RecordsSubject>(TICKET);
      return (
        <>
          <button type="button" onClick={() => setSubject({ ...TICKET, ...change })}>
            move
          </button>
          <CustomerRecordsCard brandId="brand" subject={subject} canFindByNumber />
        </>
      );
    }
    const app = renderApp(<Ticket />, { connectionsApi: api });
    await screen.findByRole('link', { name: /#2041/ });

    await app.user.click(screen.getByRole('button', { name: 'move' }));

    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it('keeps its frame and the focus through “Try again”', async () => {
    const api = answering('ok');
    const answer = await api.ticketRecords('brand', 'ticket');
    const read = vi
      .spyOn(api, 'ticketRecords')
      .mockRejectedValueOnce(new AuthError('unavailable', { status: 500 }));
    const app = renderCard(api);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    let finish: () => void = () => undefined;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(answer);
        }),
    );

    await app.user.click(retry);

    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    expect(screen.getByRole('region')).toBeInTheDocument();

    finish();

    await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Orders' })).toHaveFocus());
  });

  it('announces what an answer holds, and moves focus on “Back”', async () => {
    const app = renderCard(answering('ok'));
    await screen.findByRole('region', { name: 'Orders' });
    expect(screen.getByRole('status')).toHaveTextContent('2 orders shown');

    await findByNumber(app, '2041');
    await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 order shown'));

    await app.user.click(screen.getByRole('button', { name: /Back to this customer/ }));

    expect(screen.getByRole('heading', { name: 'Orders' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('2 orders shown');
  });

  it('isolates a record’s type with its title, and a label with its value, as one run', async () => {
    renderCard(answering('ok'));

    const link = await screen.findByRole('link', { name: /#2041/ });

    expect(link.querySelector(':scope > bdi')).toHaveTextContent('Order #2041');
    expect(screen.getByText('Aramex').parentElement).toHaveTextContent('Aramex 3401 7725 90');
    expect(screen.getByText('Aramex').parentElement?.tagName).toBe('BDI');
  });

  it('renders what a system sends as text, never as markup', async () => {
    const api = answering('ok');
    vi.spyOn(api, 'ticketRecords').mockResolvedValue({
      customer: {},
      results: [
        {
          connectionId: '0192d4e0-4c0a-7000-8000-000000000001',
          name: '<b>Shop</b>',
          kind: 'custom',
          status: 'records',
          records: [
            {
              id: '1',
              type: 'Order',
              title: '<img src=x>',
              status: '',
              date: '2026-12-01T00:00:00Z',
              url: null,
              fields: [{ label: 'Note', value: '<script>x</script>', audience: 'agent' }],
              matched: true,
              verified: true,
            },
          ],
        },
      ],
    });

    renderCard(api);

    const card = await screen.findByRole('region', { name: 'Order' });
    expect(within(card).getByText('<img src=x>')).toBeInTheDocument();
    expect(within(card).getByText('<script>x</script>')).toBeInTheDocument();
    expect(card.querySelector('img, script, b')).toBeNull();
    expect(within(card).queryByRole('link')).not.toBeInTheDocument();
  });

  it('never says “no orders” of a shop that only shows the last 60 days', async () => {
    const api = answering('ok');
    const answer = await api.ticketRecords('brand', 'ticket');
    vi.spyOn(api, 'ticketRecords').mockResolvedValue({
      ...answer,
      results: [
        {
          connectionId: '0192d4e0-4c0a-7000-8000-000000000001',
          name: 'Shop',
          kind: 'shopify',
          status: 'empty',
          recentOnlyDays: 60,
        },
      ],
    });

    renderCard(api);

    const card = await screen.findByRole('region', { name: 'Orders' });
    expect(
      within(card).getAllByText(/No orders in the last 60 days\. Older orders may exist/)[0],
    ).toBeInTheDocument();
    expect(within(card).queryByText(/No orders found/)).not.toBeInTheDocument();
  });
});
