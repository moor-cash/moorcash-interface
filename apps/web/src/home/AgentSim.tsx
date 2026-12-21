import { useEffect, useState } from 'react';

const CHECKS = [
  'Fee list answers',
  'Hot wallet above its floor',
  'Stake above the minimum',
  'No unstake started',
];

const NODES = ['Your browser', 'Moor relayer', 'Robinhood Chain'] as const;

/** One loop of the scene, a beat per step: the checks tick in, a relay crosses, gas spikes and the agent holds. */
const STEPS = 13;
const BEAT_MS = 950;

type Scene = {
  checksDone: number;
  /** Which node the request has reached; -1 before it leaves the browser. */
  at: number;
  confirmed: boolean;
  holding: boolean;
};

function sceneAt(step: number): Scene {
  const checksDone = Math.min(step, CHECKS.length);
  const relay = step - CHECKS.length;
  const holding = step === 9 || step === 10;
  return {
    checksDone,
    at: relay < 0 || holding || step > 10 ? -1 : Math.min(relay, NODES.length - 1),
    confirmed: relay >= 3 && step <= 8,
    holding,
  };
}

/** The finished picture, shown when motion is off or the card is off screen. */
const STILL: Scene = {
  checksDone: CHECKS.length,
  at: NODES.length - 1,
  confirmed: true,
  holding: false,
};

/**
 * A small simulation of Moor's relayer at work: the agent runs its checks, a private transaction goes from the
 * browser through the relayer to the chain, and the agent holds the relayer while gas is above its limit.
 */
export function AgentSim({ live }: { live: boolean }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setStep((s) => (s + 1) % STEPS), BEAT_MS);
    return () => window.clearInterval(id);
  }, [live]);
  const scene = live ? sceneAt(step) : STILL;

  return (
    <div className="asim" aria-hidden="true">
      <div className="asim__agent">
        <img
          className="asim__ghost"
          src="/brand/moor-ghost-96.webp"
          alt=""
          width={32}
          height={32}
        />
        <span className="asim__who">
          <b>Relay agent</b>
          <span className="asim__status" data-tone={scene.holding ? 'hold' : 'ok'}>
            {scene.holding ? 'Holding: gas above its limit' : 'Watching'}
          </span>
        </span>
        <span className="asim__tag">Simulation</span>
      </div>

      <ul className="asim__checks">
        {CHECKS.map((c, i) => (
          <li key={c} data-done={i < scene.checksDone || undefined}>
            <span className="asim__tick" />
            {c}
          </li>
        ))}
      </ul>

      <div className="asim__flow" data-at={scene.at} data-holding={scene.holding || undefined}>
        <span className="asim__rail">
          <span className="asim__packet" />
        </span>
        {NODES.map((n, i) => (
          <span key={n} className="asim__node" data-i={i} data-lit={i <= scene.at || undefined}>
            <span className="asim__dot" />
            {n}
          </span>
        ))}
        <span className="asim__done" data-on={scene.confirmed || undefined}>
          Confirmed
        </span>
      </div>
    </div>
  );
}
