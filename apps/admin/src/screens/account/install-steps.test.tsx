import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp } from '../../test/render.tsx';
import { InstallSteps } from './install-steps.tsx';

describe('InstallSteps and the install’s own app name (M17-11)', () => {
  const meta = document.createElement('meta');
  meta.name = 'helpdock:app-name';
  document.head.append(meta);

  afterEach(() => {
    meta.content = '';
  });

  it('names the menu item after the install’s app, even one that looks like a mark', () => {
    meta.content = '**Acme** [share] $&';
    renderApp(<InstallSteps set="chromium" />);

    expect(screen.getByText('Install **Acme** [share] $&').tagName).toBe('BDI');
  });

  it('names the new icon after it on iOS', () => {
    meta.content = 'Acme Support';
    renderApp(<InstallSteps set="ios" />);

    expect(
      screen.getByText('Open Acme Support from its new icon and sign in.'),
    ).toBeInTheDocument();
  });
});
