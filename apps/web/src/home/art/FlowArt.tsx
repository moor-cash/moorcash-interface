import { useRef, useState, type ReactNode } from 'react';
import { m, useMotionValueEvent, useScroll, useTransform, type MotionValue } from 'motion/react';

import { Logo } from './frame';
import { Swarm } from './Swarm';

function Usdc({ children }: { children: ReactNode }) {
  return (
    <>
      <Logo name="usdc" size={18} />
      {children}
    </>
  );
}

const STEPS: { title: string; body: string; shape: string; facts: [string, ReactNode][] }[] = [
  {
    title: 'Deposit into the shared pool',
    body: 'Your tokens join the pool everyone on that chain shares. Your deposit is visible onchain. Your balance in the pool is not.',
    shape: 'Shared pool',
    facts: [
      ['You deposit', <Usdc key="in">1,000.00 USDC</Usdc>],
      ['Your note, after the 0.15% fee', <Usdc key="note">998.50 USDC</Usdc>],
    ],
  },
  {
    title: 'Prove it in your browser',
    body: 'Your device builds a zero-knowledge proof that the funds are yours. Your spending key never leaves it.',
    shape: 'Zero-knowledge circuit',
    facts: [
      ['Spending key', 'Stays on your device'],
      ['Proof', '512 bytes'],
    ],
  },
  {
    title: 'Let a relayer send it',
    body: 'A relayer submits the transaction and pays the gas. The pool contract checks the proof onchain.',
    shape: 'Blocks onchain',
    facts: [
      ['Sender onchain', 'The relayer'],
      ['Your wallet', 'Not in the transaction'],
    ],
  },
];

/** A step's stretch of the line, filled by the scroll that belongs to it. */
function Fill({ progress, i }: { progress: MotionValue<number>; i: number }) {
  const fill = useTransform(progress, [i / STEPS.length, (i + 1) / STEPS.length], [0, 1]);
  return <m.i style={{ ['--fill' as string]: fill }} />;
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
                <div className="art-flow__more">
                  <div>
                    <p>{s.body}</p>
                    <dl>
                      {s.facts.map(([name, value]) => (
                        <div key={name}>
                          <dt>{name}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </div>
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
