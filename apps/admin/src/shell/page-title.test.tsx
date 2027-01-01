import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { writeAppName } from '../install/public-info.js';
import { pageTitle, usePageTitle } from './page-title.js';

describe('page title', () => {
  it('names the page before the product', () => {
    expect(pageTitle('Tickets')).toBe('Tickets · Helpdock');
    expect(pageTitle('  ')).toBe('Helpdock');
    expect(pageTitle(undefined)).toBe('Helpdock');
  });

  it('sets the document title and follows the page', () => {
    const { rerender } = renderHook(({ page }) => usePageTitle(page), {
      initialProps: { page: 'Reports' },
    });
    expect(document.title).toBe('Reports · Helpdock');
    rerender({ page: 'Contacts' });
    expect(document.title).toBe('Contacts · Helpdock');
  });

  it('ends in the install’s own app name, and follows a name saved on the page (M17-11)', () => {
    const meta = document.createElement('meta');
    meta.name = 'helpdock:app-name';
    meta.content = 'Acme Desk';
    document.head.append(meta);
    renderHook(() => usePageTitle('System'));
    expect(document.title).toBe('System · Acme Desk');

    act(() => {
      writeAppName('Nour Clinic');
    });

    expect(document.title).toBe('System · Nour Clinic');
    meta.remove();
  });
});
