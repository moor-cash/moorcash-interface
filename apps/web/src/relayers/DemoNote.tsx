import { Info } from '@phosphor-icons/react';

import { Reveal } from '../components/Presence';
import { DEMO_SENT_NOTE } from './example';

/** The last step of every example action and the join flow before launch: what would happen, and that it didn't. */
export function DemoNote({ show, text = DEMO_SENT_NOTE }: { show: boolean; text?: string }) {
  return (
    <Reveal show={show}>
      <p className="rl-demo-note" role="status">
        <Info size={16} aria-hidden="true" />
        <span>{text}</span>
      </p>
    </Reveal>
  );
}
