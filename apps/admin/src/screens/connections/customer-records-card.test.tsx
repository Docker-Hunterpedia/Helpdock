import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MockConnectionsApi, type MockRecordsScenario } from '../../connections/mock-api.js';
import { renderApp } from '../../test/render.tsx';
import { CustomerRecordsCard } from './customer-records-card.tsx';

const renderCard = (
  connectionsApi: MockConnectionsApi,
  { canFindByNumber = true }: { canFindByNumber?: boolean } = {},
) =>
  renderApp(
    <CustomerRecordsCard
      brandId="brand"
      subject={{ kind: 'ticket', id: 'ticket' }}
      canFindByNumber={canFindByNumber}
    />,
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

    expect(await screen.findByRole('status')).toHaveTextContent(
      /has not proved that .?mona@example\.com.? is theirs/,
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

    expect(await screen.findByText(/Not matched to this customer/)).toBeInTheDocument();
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
});
