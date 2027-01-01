import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ComposerDraftsProvider, useComposerDraft } from './use-composer-draft.tsx';

function Probe(): ReactNode {
  const { draft, set } = useComposerDraft('helpdock', 'ticket-1');

  return (
    <input aria-label="Draft" value={draft.body} onChange={(e) => set('body', e.target.value)} />
  );
}

describe('ComposerDraftsProvider', () => {
  it('gives another person a store of their own, and the first one nothing back', async () => {
    const as = (userId: string) => (
      <ComposerDraftsProvider userId={userId}>
        <Probe />
      </ComposerDraftsProvider>
    );
    const { rerender } = render(as('lina'));
    await userEvent.type(screen.getByLabelText('Draft'), 'Mine');

    rerender(as('omar'));
    expect(screen.getByLabelText('Draft')).toHaveValue('');
    rerender(as('lina'));

    expect(screen.getByLabelText('Draft')).toHaveValue('');
  });
});
