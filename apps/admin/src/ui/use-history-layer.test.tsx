import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { describe, expect, it } from 'vitest';
import { useChoiceLayer, useHistoryLayer, useLeaveLayers } from './use-history-layer.js';

const setup = () =>
  renderHook(
    () => ({
      details: useHistoryLayer('details'),
      status: useHistoryLayer('details/status'),
      location: useLocation(),
      navigate: useNavigate(),
    }),
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <MemoryRouter
          initialEntries={[
            '/elsewhere',
            { pathname: '/tickets/7', search: '?view=all', state: { returnTo: '/notifications' } },
          ]}
          initialIndex={1}
        >
          {children}
        </MemoryRouter>
      ),
    },
  );

describe('useHistoryLayer', () => {
  it('adds an entry with the same address, keeping the other state', () => {
    const { result } = setup();
    act(() => result.current.details.show());

    expect(result.current.details.open).toBe(true);
    expect(result.current.location.pathname).toBe('/tickets/7');
    expect(result.current.location.search).toBe('?view=all');
    expect(result.current.location.state).toEqual({
      returnTo: '/notifications',
      layers: ['details'],
    });
  });

  it('closes the choice first and then the sheet, by hide or by Back', () => {
    const { result } = setup();
    act(() => result.current.details.show());
    act(() => result.current.status.show());

    act(() => {
      void result.current.navigate(-1);
    });
    expect(result.current.status.open).toBe(false);
    expect(result.current.details.open).toBe(true);

    act(() => result.current.details.hide());
    expect(result.current.details.open).toBe(false);
    expect(result.current.location.pathname).toBe('/tickets/7');
  });

  it('takes a choice along when the sheet under it is closed', () => {
    const { result } = setup();
    act(() => result.current.details.show());
    act(() => result.current.status.show());
    act(() => result.current.details.hide());

    expect(result.current.details.open).toBe(false);
    expect(result.current.status.open).toBe(false);
    expect(result.current.location.pathname).toBe('/tickets/7');
  });

  it('goes back once however fast ✕ is pressed', () => {
    const { result } = setup();
    act(() => result.current.details.show());
    act(() => {
      result.current.details.hide();
      result.current.details.hide();
    });

    expect(result.current.location.pathname).toBe('/tickets/7');
  });

  it('adds one entry however fast it is opened', () => {
    const { result } = setup();
    act(() => {
      result.current.details.show();
      result.current.details.show();
    });
    act(() => result.current.details.hide());

    expect(result.current.details.open).toBe(false);
    expect(result.current.location.pathname).toBe('/tickets/7');
  });

  it('can be opened again after it was closed', () => {
    const { result } = setup();
    act(() => result.current.details.show());
    act(() => result.current.details.hide());
    act(() => result.current.details.show());

    expect(result.current.details.open).toBe(true);
  });
});

describe('useChoiceLayer', () => {
  const choosing = () =>
    renderHook(
      () => ({
        sheet: useHistoryLayer('details'),
        choices: useChoiceLayer('details'),
        navigate: useNavigate(),
      }),
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <MemoryRouter initialEntries={['/tickets/7']}>{children}</MemoryRouter>
        ),
      },
    );

  it('names the choice that is open, and Back leaves it for the sheet', () => {
    const { result } = choosing();
    act(() => result.current.sheet.show());
    act(() => result.current.choices.show('status'));

    expect(result.current.choices.choice).toBe('status');

    act(() => {
      void result.current.navigate(-1);
    });
    expect(result.current.choices.choice).toBeNull();
    expect(result.current.sheet.open).toBe(true);
  });

  it('leaves the choice with hide, keeping the sheet', () => {
    const { result } = choosing();
    act(() => result.current.sheet.show());
    act(() => result.current.choices.show('priority'));
    act(() => result.current.choices.hide());

    expect(result.current.choices.choice).toBeNull();
    expect(result.current.sheet.open).toBe(true);
  });
});

describe('useLeaveLayers', () => {
  it('goes back past every layer when the window grows wide, and no further', () => {
    const { result, rerender } = renderHook(
      ({ wide }: { readonly wide: boolean }) => {
        useLeaveLayers(wide);
        return {
          sheet: useHistoryLayer('details'),
          choices: useChoiceLayer('details'),
          location: useLocation(),
        };
      },
      {
        initialProps: { wide: false },
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <MemoryRouter initialEntries={['/tickets', '/tickets/7']} initialIndex={1}>
            {children}
          </MemoryRouter>
        ),
      },
    );
    act(() => result.current.sheet.show());
    act(() => result.current.choices.show('status'));

    rerender({ wide: true });

    expect(result.current.sheet.open).toBe(false);
    expect(result.current.choices.choice).toBeNull();
    expect(result.current.location.pathname).toBe('/tickets/7');
  });
});
