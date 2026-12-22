import { useRef, useState, type ReactNode } from 'react';
import { m, useMotionValueEvent, useScroll, useTransform, type MotionValue } from 'motion/react';

import { Swarm } from './Swarm';

const STEPS = [
  {
    title: 'Deposit into the shared pool',
    body: 'Your tokens join one pool that everyone uses, so no balance in it points back to a wallet.',
    shape: 'Shared pool',
  },
  {
    title: 'Prove it in your browser',
    body: 'Your device builds a zero-knowledge proof that the funds are yours. Your spending key never leaves it.',
    shape: 'Zero-knowledge circuit',
  },
  {
    title: 'Let a relayer send it',
    body: 'A relayer submits the transaction and pays the gas. The pool contract checks the proof onchain.',
    shape: 'Blocks onchain',
  },
];

/** The line over a step, filled by the scroll that belongs to it. */
function Fill({ progress, i }: { progress: MotionValue<number>; i: number }) {
  const scaleX = useTransform(progress, [i / STEPS.length, (i + 1) / STEPS.length], [0, 1]);
  return <m.i style={{ scaleX }} />;
}

/**
 * The path of a private transaction. The section holds still while the page scrolls through it, and the scroll alone
 * brings in each step and reshapes the swarm beside it, forwards or back.
 */
export function FlowArt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 64px', 'end end'] });
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    setStep(Math.min(STEPS.length - 1, Math.floor(p * STEPS.length)));
  });
  return (
    <div ref={ref} className="art-flow">
      <div className="art-flow__pin">
        {children}
        <div className="art-flow__body">
          <ol>
            {STEPS.map((s, i) => (
              <li
                key={s.title}
                data-reached={i <= step || undefined}
                data-active={i === step || undefined}
              >
                <Fill progress={scrollYProgress} i={i} />
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
          <div className="art-flow__stage" aria-hidden="true">
            <Swarm progress={scrollYProgress} step={step} />
            <p>
              {STEPS.map((s, i) => (
                <span key={s.shape} data-active={i === step || undefined}>
                  {s.shape}
                </span>
              ))}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
