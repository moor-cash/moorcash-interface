import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { InfoTip, Term } from '../src/components/InfoTip';

describe('InfoTip', () => {
  it('describes its button with the explanation without opening', () => {
    render(<InfoTip label="What is a pool?">Where private balances are held.</InfoTip>);
    const button = screen.getByRole('button', { name: 'What is a pool?' });
    expect(button).toHaveAccessibleDescription('Where private balances are held.');
    expect(document.querySelector('.itip-pop')).toBeNull();
  });

  it('opens on tap, then closes on Escape and on a tap elsewhere', () => {
    render(
      <div>
        <InfoTip label="What is gas?">The network fee.</InfoTip>
        <p>Outside</p>
      </div>,
    );
    const button = screen.getByRole('button', { name: 'What is gas?' });
    fireEvent.click(button);
    expect(document.querySelector('.itip-pop')).toHaveTextContent('The network fee.');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button).not.toHaveAttribute('data-open');

    fireEvent.click(button);
    expect(button).toHaveAttribute('data-open');
    fireEvent.pointerDown(screen.getByText('Outside'));
    expect(button).not.toHaveAttribute('data-open');
  });

  it('draws the caution tone and names a plain-text term', () => {
    render(
      <Term tip="Can be lost if the relayer misbehaves." tone="caution">
        Stake
      </Term>,
    );
    const button = screen.getByRole('button', { name: 'What does “Stake” mean?' });
    expect(button).toHaveClass('itip--caution');
  });
});
