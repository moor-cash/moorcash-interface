import { useRef, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { CheckCircleBold, SendPlaneBold } from '../../components/icons';
import { useReducedMotion } from '../../lib/motion';
import { EASE, useTicker } from '../motion';
import { Logo } from './frame';
import { noise } from './noise';
import './relay.css';

const hex = (seed: number) => `0x${noise(seed, 4)}…${noise(seed + 50, 4)}`;

/** The relayers on offer. Moor's own stands among the others, with nothing to set it apart. */
const RELAYERS = [21, 22, 23, 0, 25, 26, 27].map((seed) => ({
  name: seed ? hex(seed) : 'Moor relayer',
  address: hex(seed || 24),
}));
/** Which relayer each round draws. */
const DRAWS = [2, 5, 0, 3, 6, 1, 4];
/** Beats of a round: the form, the proof, the draw, the send, and two for the result to stand. */
const BEATS = 6;
/** Turns of the reel before it stops, and the height of one of its rows. */
const TURNS = 3;
const ROW = 44;

const ACTIONS = ['Send privately', 'Making the proof', 'Drawing a relayer', 'Sending', 'Sent'];

/** The relayers on a reel that spins and stops on the one drawn. */
function Reel({ drawn, spun }: { drawn: number; spun: boolean }) {
  const names = Array.from({ length: TURNS + 1 }, () => RELAYERS).flat();
  const stop = (TURNS - 1) * RELAYERS.length + drawn;
  return (
    <div className="rl-reel">
      <m.div
        initial={false}
        animate={{ y: spun ? ROW - stop * ROW : 0 }}
        transition={spun ? { duration: 1.35, ease: EASE } : { duration: 0 }}
      >
        {names.map((r, i) => (
          <p key={i} data-on={(spun && i === stop) || undefined}>
            <SendPlaneBold size={16} aria-hidden="true" />
            {r.name}
          </p>
        ))}
      </m.div>
    </div>
  );
}

function Field({
  name,
  wait,
  extra,
  children,
}: {
  name: string;
  wait: boolean;
  /** Left out on a phone. */
  extra?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-extra={extra || undefined}>
      <dt>{name}</dt>
      <dd data-wait={wait || undefined}>{children}</dd>
    </div>
  );
}

/** Two screens of one payment: the send in Moor, and the same transaction as a block explorer shows it. */
export function RelayArt() {
  const ref = useRef<HTMLDivElement>(null);
  const tick = useTicker(ref, 1500);
  // Without motion the round is shown finished, so the explorer isn't left blank.
  const beat = useReducedMotion() ? BEATS - 1 : tick % BEATS;
  const round = Math.floor(tick / BEATS);
  const drawn = DRAWS[round % DRAWS.length]!;
  const sent = beat > 3;
  const action = ACTIONS[Math.min(beat, ACTIONS.length - 1)]!;

  return (
    <div ref={ref} className="rl" aria-hidden="true">
      <div className="rl-explorer">
        <header>
          <span>Block explorer</span>
          <span className="rl-search">Search by address</span>
        </header>
        <div className="rl-explorer__title">
          <h3>Transaction</h3>
          <code>{sent ? hex(60 + round) : '0x…'}</code>
          <AnimatePresence initial={false}>
            {sent && (
              <m.span
                key={round}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: EASE }}
              >
                <CheckCircleBold size={16} />
                Success
              </m.span>
            )}
          </AnimatePresence>
        </div>
        <dl>
          <Field name="From" wait={!sent}>
            <code>{RELAYERS[drawn]!.address}</code>
            <small>a relayer</small>
          </Field>
          <Field name="To" wait={!sent} extra>
            Shared pool
          </Field>
          <Field name="Gas" wait={!sent} extra>
            Paid by the relayer
          </Field>
          <Field name="Proof" wait={!sent} extra>
            Valid
          </Field>
          <Field name="Amount" wait={!sent}>
            <i>Not shown</i>
          </Field>
          <Field name="Recipient" wait={!sent}>
            <i>Not shown</i>
          </Field>
        </dl>
        <footer data-on={sent || undefined}>
          <span>
            Your wallet <code>0x71c4…09ae</code>
          </span>
          <b>No match in this transaction</b>
        </footer>
      </div>

      <div className="rl-send">
        <h3>Send</h3>
        <div className="rl-send__amount">
          <b>250</b>
          <span>
            <Logo name="usdc" size={24} />
            USDC
          </span>
        </div>
        <dl>
          <div>
            <dt>To</dt>
            <dd>
              <code>moor1qv7x…8k2d</code>
            </dd>
          </div>
          <div>
            <dt>From</dt>
            <dd>Private balance</dd>
          </div>
        </dl>
        <p className="rl-send__label">Relayer, picked at random</p>
        <Reel key={round} drawn={drawn} spun={beat > 1} />
        <div className="rl-send__button">
          <span style={{ transform: `scaleX(${Math.min(1, beat / 4)})` }} />
          <AnimatePresence initial={false} mode="popLayout">
            <m.b
              key={action}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              {sent && <CheckCircleBold size={18} />}
              {action}
            </m.b>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
