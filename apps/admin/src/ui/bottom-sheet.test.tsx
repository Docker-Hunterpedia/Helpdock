import { screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test/render.tsx';
import { BottomSheet } from './bottom-sheet.tsx';

function Harness({ onClose }: { onClose(): void }): ReactNode {
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <BottomSheet
        open={open}
        title={choosing ? 'Status' : 'Details'}
        onBack={choosing ? () => setChoosing(false) : undefined}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      >
        {choosing ? (
          <p>Choose one</p>
        ) : (
          <button type="button" data-sheet-row="status" onClick={() => setChoosing(true)}>
            Status row
          </button>
        )}
      </BottomSheet>
    </>
  );
}

const setup = () => {
  const onClose = vi.fn();

  return { ...renderApp(<Harness onClose={onClose} />), onClose };
};

describe('BottomSheet', () => {
  it('is a modal dialog named by its title, and gives focus back when closed', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Open' }));

    const dialog = screen.getByRole('dialog', { name: 'Details' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('leaves a choice on Esc before closing, and returns focus to its row', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Status row' }));
    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Status row' })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
