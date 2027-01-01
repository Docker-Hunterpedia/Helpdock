import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../../test/render.tsx';
import { fakeSystemApi } from './fixtures.js';
import { InstalledAppCard } from './installed-app-card.tsx';
import type { SystemApi } from './system-api.js';

const render = (overrides: Partial<SystemApi> = {}) => {
  renderApp(<InstalledAppCard api={fakeSystemApi(overrides)} />);
  return userEvent.setup();
};

const input = () => screen.findByRole('textbox', { name: 'App name' });

describe('InstalledAppCard (M17-11)', () => {
  const meta = document.createElement('meta');
  meta.name = 'helpdock:app-name';
  document.head.append(meta);

  afterEach(() => {
    meta.content = '';
  });

  it('saves the trimmed name, previews it and says to install again', async () => {
    const saveAppSettings = vi.fn(async ({ name }: { name: string }) => ({ name, locked: false }));
    const user = render({ saveAppSettings });
    expect(await input()).toHaveAttribute('placeholder', 'Helpdock');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.type(await input(), '  Acme Support ');
    expect(screen.getByTestId('app-name-preview')).toHaveTextContent('Acme Support');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('install it again');
    expect(saveAppSettings).toHaveBeenCalledWith({ name: 'Acme Support' });
    expect(meta.content).toBe('Acme Support');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
  });

  it.each([
    ['a'.repeat(31), 'Use at most 30 characters.'],
    ['Acme \u202E', 'Remove the line breaks or hidden characters.'],
  ])('does not send %j, and says why', async (name, message) => {
    const saveAppSettings = vi.fn();
    const user = render({ saveAppSettings });

    await user.click(await input());
    await user.paste(name);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(saveAppSettings).not.toHaveBeenCalled();
  });

  it('keeps what was typed when the save fails', async () => {
    const user = render({
      saveAppSettings: async () => {
        throw new Error('offline');
      },
    });

    await user.type(await input(), 'Acme');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(await input()).toHaveValue('Acme');
  });

  it('is read-only with no Save when the environment sets the name', async () => {
    render({ appSettings: async () => ({ name: 'Pinned', locked: true }) });

    expect(await input()).toHaveAttribute('readonly');
    expect(screen.getByText(/Locked by HD_APP_NAME/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('says so when the name cannot be read', async () => {
    render({
      appSettings: async () => {
        throw new Error('offline');
      },
    });

    expect(await screen.findByText('The app name could not be read.')).toBeInTheDocument();
  });

  it('does not save on Enter while the environment sets the name', async () => {
    const saveAppSettings = vi.fn();
    const user = render({
      appSettings: async () => ({ name: 'Pinned', locked: true }),
      saveAppSettings,
    });

    await user.type(await input(), '{Enter}');

    expect(saveAppSettings).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
