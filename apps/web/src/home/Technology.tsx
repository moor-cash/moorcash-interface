import type { ReactNode } from 'react';

import { ArrowRightUpLinear } from '../components/icons';
import { Link } from '../components/Link';
import { ONE_CONFIRMATION } from '../lib/features';
import './art/flow.css';
import { FlowArt } from './art/FlowArt';
import { Cipher, Rounds } from './art/TechArt';
import './art/tech.css';
import { LevelBars, TorusArt } from './art/TorusArt';
import { TreeArt } from './art/TreeArt';
import { SectionTitle } from './kit';

const SPECS: { part: string; name: string; body: ReactNode; art?: ReactNode }[] = [
  {
    part: 'Proof',
    name: 'Groth16',
    body: 'A zk-SNARK made in your browser. Your spending keys never leave it.',
    art: <code>π = (A, B, C)</code>,
  },
  {
    part: 'Verifier',
    name: 'EIP\u20112537',
    body: 'Every proof is checked onchain. EVM chains do it with the BLS12-381 precompile.',
    art: <code>0x0f pairing check</code>,
  },
  {
    part: 'State',
    name: 'Depth-32 Merkle tree',
    body: 'Room for 4,294,967,296 notes per chain. Nullifiers stop any being spent twice.',
    art: <TreeArt />,
  },
  {
    part: 'Hash',
    name: 'Poseidon2',
    body: '8 full and 56 partial rounds, designed for zero-knowledge proofs.',
    art: <Rounds />,
  },
  {
    part: 'Encryption',
    name: 'ChaCha20-Poly1305',
    body: 'With ristretto255 and BLAKE2b, so only the sender and the recipient can read a note.',
    art: <Cipher />,
  },
  {
    part: 'Address',
    name: 'bech32m and F4Jumble',
    body: 'Changing one character scrambles the rest, so look-alikes stand out.',
    art: <code>moor1qv7x…8k2d</code>,
  },
  {
    part: 'Deposit',
    name: 'EIP\u20117702 and EIP\u20115792',
    body: 'Wallets that support them approve and deposit a token in one confirmation.',
    art: <code>approve + deposit</code>,
  },
  {
    part: 'Setup',
    name: 'Powers of Tau and phase 2',
    body: (
      <>
        Moor’s own ceremony finished in December 2026.{' '}
        <Link href="/ceremony">See the ceremony</Link>
      </>
    ),
  },
];

export function Technology() {
  return (
    <section aria-labelledby="tech-title" className="tw:pt-24 tw:md:pt-36">
      <div className="hm-wrap">
        <FlowArt>
          <SectionTitle
            id="tech-title"
            lead="Privacy you can verify,"
            tail={'on 128\u2011bit\u2011class cryptography'}
          />
        </FlowArt>
        <div className="hx-spec">
          <div className="hx-spec__aside">
            <p className="hx-spec__figure">128-bit-class</p>
            <p className="hx-lede">
              Moor proves on BLS12-381, a stronger curve than the BN254 many proof systems still run
              on.
            </p>
            <div className="hx-spec__curve" aria-hidden="true">
              <TorusArt />
            </div>
            <LevelBars />
          </div>
          <div className="hx-spec__list">
            <dl>
              {SPECS.filter((s) => ONE_CONFIRMATION || s.part !== 'Deposit').map((s) => (
                <div key={s.part}>
                  <dt>{s.part}</dt>
                  <dd>
                    <b>{s.name}</b>
                    <span>{s.body}</span>
                  </dd>
                  {s.art && (
                    <dd className="hx-spec__art" aria-hidden="true">
                      {s.art}
                    </dd>
                  )}
                </div>
              ))}
            </dl>
            <Link href="https://github.com/moor-cash" className="hx-link">
              Read the code on GitHub
              <span className="tw:sr-only"> (opens in a new tab)</span>
              <ArrowRightUpLinear size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
