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

    const name = screen.getByText('**Acme** [share] $&');
    expect(name.tagName).toBe('BDI');
    expect(name.closest('strong')).toHaveTextContent('Install **Acme** [share] $&');
  });

  it('isolates the name inside a sentence, so another script does not reorder it', () => {
    meta.content = 'دعم أكمي';
    renderApp(<InstallSteps set="ios" />);

    const name = screen.getByText('دعم أكمي');
    expect(name.tagName).toBe('BDI');
    expect(name.parentElement).toHaveTextContent('Open دعم أكمي from its new icon and sign in.');
  });
});
