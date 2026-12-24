import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { FeeIncrease } from '../src/components/FeeIncrease';

it('answers Escape itself when another dialog asked it', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const outer = vi.fn();
  const onCancel = vi.fn();
  render(
    <div onKeyDown={outer}>
      <FeeIncrease
        native="ETH"
        previousFee={0.001}
        newFee={0.002}
        relayer="0x12…34"
        onContinue={() => undefined}
        onCancel={onCancel}
      />
    </div>,
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'Stop here' }), { key: 'Escape' });
  await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
  expect(outer).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
