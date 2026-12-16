import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Listbox } from '../src/components/Listbox';

const OPTIONS = [
  { value: 'auto', label: 'Choose automatically' },
  { value: 'a', label: '0xaaaa…aaaa', detail: 'relay.one · 0.0001 ETH' },
  { value: 'b', label: '0xbbbb…bbbb', detail: 'relay.two · 0.0002 ETH' },
];

function Harness() {
  const [value, setValue] = useState('auto');
  return <Listbox label="Relayer" value={value} options={OPTIONS} onChange={setValue} />;
}

describe('Listbox', () => {
  it('names the trigger with its label and the current choice', () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Relayer Choose automatically' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens on the current option, moves with the arrows and picks with a click', () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: /Relayer/ });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const list = screen.getByRole('listbox', { name: 'Relayer' });
    expect(list).toBeInTheDocument();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveFocus();

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(options[1]).toHaveFocus();
    fireEvent.keyDown(document, { key: 'End' });
    expect(options[2]).toHaveFocus();

    fireEvent.click(options[2]!);
    expect(screen.getByRole('button', { name: /0xbbbb…bbbb/ })).toHaveFocus();
  });

  it('closes on Escape and returns focus to the trigger', () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: /Relayer/ });
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
