import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ cancel: vi.fn(), notify: vi.fn() }));
vi.mock('../src/lib/session', () => ({
  useSession: () => ({
    localPool: { toSolana: { cancel: session.cancel } },
    notify: session.notify,
    refreshBalance: vi.fn(),
    syncLocal: () => Promise.resolve(0),
  }),
}));

import { solanaTestWallet } from '../src/dev/solanaTestWallet';
import { connectSolana, disconnectSolana, solanaWallet } from '../src/lib/solanaWallet';
import type { OpenOrder } from '../src/private/solanaOrders';
import { OpenOrders } from '../src/swap/OpenOrders';

const order: OpenOrder = {
  id: '0x00000000000000000000000000000000000000a1',
  state: 'returned',
  sold: 1,
  from: 'ETH',
  mint: '1'.repeat(32),
  to: 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs',
  back: { amount: 2_990, token: 'USDG' },
};
const show = (over: Partial<OpenOrder>) =>
  render(
    <LazyMotion features={domAnimation}>
      <OpenOrders list={[{ ...order, ...over }]} refresh={() => Promise.resolve()} />
    </LazyMotion>,
  );

beforeEach(() => {
  session.cancel.mockReset().mockResolvedValue('sent');
  session.notify.mockReset();
});
afterEach(disconnectSolana);

describe('an order the user’s own wallet has to finish', () => {
  // The order's terms are in the call, so anyone can read that this wallet and the one on Solana belong together.
  it.each<[string, Partial<OpenOrder>, string]>([
    ['never started', { state: 'waiting' }, 'Take the money back'],
    ['came back', { state: 'returned' }, 'Take the money back'],
    ['nobody fills', { state: 'open', overdue: true }, 'Connect a Solana wallet to cancel'],
  ])('says that this links the wallet to it when it %s', (_, over, button) => {
    show(over);
    expect(screen.getByRole('button', { name: button })).toBeDefined();
    expect(document.body.textContent).toContain('anyone can see it’s the one behind this swap');
  });

  it('cannot be started again once its price is out of date', () => {
    show({ state: 'waiting', overdue: true });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Take the money back',
    ]);
    expect(document.body.textContent).toContain('didn’t start in time');
  });

  it('is cancelled from the Solana wallet that is connected', async () => {
    await connectSolana(solanaTestWallet);
    show({ state: 'open', overdue: true });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the swap' }));
    await waitFor(() =>
      expect(session.notify).toHaveBeenCalledWith(
        'The swap is cancelled. The money is on its way back.',
      ),
    );
    expect(session.cancel).toHaveBeenCalledWith(order.id, solanaWallet(), expect.any(Function));
  });

  it('offers nothing while the bridge still has time', () => {
    show({ state: 'open', overdue: false });
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.body.textContent).toContain('On its way');
  });
});
