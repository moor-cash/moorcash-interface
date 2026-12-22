import { copyText } from '../lib/copy';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { RollingNumber } from '../components/RollingNumber';

import {
  CEREMONY_URL,
  downloadKey,
  fetchStatus,
  groupHash,
  joinQueue,
  leaveQueue,
  queuePosition,
  uploadKey,
} from '../lib/ceremony';
import type { CeremonyStatus } from '../lib/ceremony';

const PHASES = {
  1: 'Powers of Tau, the general part of the key.',
  2: 'The part made for Moor’s own circuit.',
} as const;

type Step =
  | { kind: 'idle' }
  | { kind: 'waiting'; ticket: string; ahead: number }
  | { kind: 'downloading'; ticket: string; share: number }
  | { kind: 'contributing'; ticket: string }
  | { kind: 'uploading'; ticket: string }
  | { kind: 'done'; index: number; hash: string }
  | { kind: 'failed'; message: string };

const POLL_MS = 4000;

/**
 * The ceremony is complete; with no coordinator configured the page shows its result, read from the published
 * transcript. A configured coordinator still drives the live status and the contribution form.
 */
const FINISHED = !CEREMONY_URL;
const ACCEPTED = { 1: 21, 2: 47 } as const;
const TRANSCRIPT_URL = 'https://github.com/moor-cash/moorcash-ceremony/blob/main/TRANSCRIPT.md';

/** Runs one contribution in a worker; the randomness never leaves it. */
function contributeInWorker(key: Uint8Array, name: string, text: string, phase: 1 | 2) {
  return new Promise<{ key: Uint8Array; hash: string }>((resolve, reject) => {
    const worker = new Worker(new URL('../private/ceremony.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent<{ key?: Uint8Array; hash?: string; error?: string }>) => {
      worker.terminate();
      if (e.data.key && e.data.hash) resolve({ key: e.data.key, hash: e.data.hash });
      else reject(new Error(e.data.error ?? 'The contribution failed'));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'The contribution failed'));
    };
    worker.postMessage({ key, name, text, phase }, [key.buffer]);
  });
}

export function CeremonyPage() {
  const [status, setStatus] = useState<CeremonyStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);
  const ticketRef = useRef<string | null>(null);

  const refresh = useCallback(() => {
    if (!CEREMONY_URL) return;
    fetchStatus().then(
      (s) => {
        setStatus(s);
        setLoadError('');
      },
      () => setLoadError('Couldn’t reach the ceremony coordinator. Try again in a moment.'),
    );
  }, []);

  useEffect(refresh, [refresh]);

  // Leaving the page gives the place in the queue back.
  useEffect(
    () => () => {
      if (ticketRef.current) void leaveQueue(ticketRef.current);
    },
    [],
  );

  const run = useCallback(
    async (ticket: string) => {
      try {
        const latest = await fetchStatus();
        setStep({ kind: 'downloading', ticket, share: 0 });
        const key = await downloadKey(latest.latest, (share) =>
          setStep({ kind: 'downloading', ticket, share }),
        );
        setStep({ kind: 'contributing', ticket });
        const result = await contributeInWorker(
          key,
          name.trim() || 'anonymous',
          text,
          latest.phase ?? 2,
        );
        setStep({ kind: 'uploading', ticket });
        const accepted = await uploadKey(ticket, result.key);
        ticketRef.current = null;
        setStep({ kind: 'done', index: accepted.index, hash: accepted.hash });
        refresh();
      } catch (error) {
        ticketRef.current = null;
        setStep({
          kind: 'failed',
          message: error instanceof Error ? error.message : 'The contribution failed',
        });
      }
    },
    [name, text, refresh],
  );

  // While waiting, check the queue now and then; start as soon as it is this browser's turn.
  useEffect(() => {
    if (step.kind !== 'waiting') return;
    const timer = setInterval(() => {
      queuePosition(step.ticket).then(
        (ahead) => {
          if (ahead === 0) void run(step.ticket);
          else if (ahead < 0)
            setStep({ kind: 'failed', message: 'Your place in the queue expired.' });
          else setStep({ kind: 'waiting', ticket: step.ticket, ahead });
        },
        () => undefined,
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [step, run]);

  const start = async () => {
    setCopied(false);
    try {
      const { ticket, position } = await joinQueue(name.trim());
      ticketRef.current = ticket;
      if (position === 0) void run(ticket);
      else setStep({ kind: 'waiting', ticket, ahead: position });
    } catch (error) {
      setStep({
        kind: 'failed',
        message: error instanceof Error ? error.message : 'Couldn’t join the queue',
      });
    }
  };

  const busy = !['idle', 'done', 'failed'].includes(step.kind);
  // Only what the coordinator reports: no dates or counts until there are real ones.
  const phaseState = (n: 1 | 2) => {
    if (FINISHED) return 'Closed';
    if (!status) return loadError ? 'Unknown' : 'Checking…';
    const now = status.phase ?? 2;
    return now > n ? 'Closed' : now === n ? 'Open' : 'Not open yet';
  };

  return (
    <article className="legal ceremony">
      <header className="legal__head">
        <h1>Trusted setup ceremony</h1>
      </header>

      <section className="ceremony__status" aria-labelledby="ceremony-status-title">
        <h2 id="ceremony-status-title" className="ceremony__status-title">
          Status
        </h2>
        <ol className="ceremony__phases" aria-label="Ceremony phases">
          {([1, 2] as const).map((n) => {
            const state = phaseState(n);
            return (
              <li
                key={n}
                data-state={state === 'Open' ? 'open' : state === 'Closed' ? 'closed' : 'idle'}
              >
                <span className="ceremony__phase">
                  <b>Phase {n}</b>
                  <span>{PHASES[n]}</span>
                </span>
                {/* Keyed by the state, so a change ("Checking…" to "Open") fades in instead of swapping. */}
                <span key={state} className="ceremony__state">
                  {state}
                </span>
              </li>
            );
          })}
        </ol>
        {FINISHED && (
          <p className="ceremony__note">
            Both phases are closed. Phase 1 took {ACCEPTED[1]} contributions and phase 2 took{' '}
            {ACCEPTED[2]}, each sealed with a public drand beacon.
          </p>
        )}
      </section>

      <div className="prose">
        <p>
          Moor’s proofs need a key made from secret random numbers. Whoever knew all of them could
          forge a proof and drain the pool. So the key is made by many people in turn: each one
          mixes in their own randomness and throws it away. The key is made in two phases, and as
          long as one person in each phase was honest, nobody can forge a proof.
        </p>
        {FINISHED ? (
          <>
            <h2>Check the result</h2>
            <p>
              Every accepted contribution is listed in the{' '}
              <a href={TRANSCRIPT_URL} target="_blank" rel="noopener noreferrer">
                transcript
              </a>{' '}
              with its hash. If your contribution was accepted, the hash your browser showed you is
              there. Anyone can check the final keys with snarkjs, using the commands in the
              ceremony repository.
            </p>
            <p>
              The ceremony made the proving key. It didn’t review the circuit or the contracts, and
              it isn’t a promise that funds are safe.
            </p>
          </>
        ) : (
          <>
            <h2>How to take part</h2>
            <ol className="ceremony__steps tint">
              <li>
                Your browser downloads the latest file, about {status?.phase === 1 ? '150' : '85'}{' '}
                MB.
              </li>
              <li>It mixes in randomness that never leaves this page.</li>
              <li>
                It sends the new file back to be checked. Use a computer if you can; a phone may
                struggle.
              </li>
            </ol>
            <p>
              Use a device you trust and close the page when you’re done. Taking part doesn’t review
              the circuit or the contracts, and it isn’t a promise that funds are safe.
            </p>
            <p>
              You can stay anonymous. If you took part in phase 1, please come back for phase 2.
            </p>
          </>
        )}
      </div>

      {CEREMONY_URL && (
        <>
          <form
            className="ceremony__form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void start();
            }}
          >
            <label className="ceremony__field">
              <span>Name or nickname (optional, shown publicly)</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={64}
                autoComplete="off"
                placeholder="anonymous"
                disabled={busy}
              />
            </label>
            <label className="ceremony__field">
              <span>Extra randomness (optional, never sent): type anything</span>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                autoComplete="off"
                disabled={busy}
              />
            </label>
            <button type="submit" className="act act--primary" disabled={busy}>
              {busy ? 'Contributing…' : 'Contribute'}
            </button>
          </form>

          <p className="ceremony__progress" role="status" aria-live="polite">
            <span key={step.kind} className="ceremony__progress-line">
              {step.kind === 'waiting' && (
                <>
                  You’re in the queue. <RollingNumber value={String(step.ahead)} />{' '}
                  {step.ahead === 1 ? 'person is' : 'people are'} ahead of you. Keep this page open.
                </>
              )}
              {step.kind === 'downloading' && (
                <>
                  Downloading the latest file
                  {step.share > 0 && (
                    <>
                      {' ('}
                      <RollingNumber value={`${Math.round(step.share * 100)}%`} />)
                    </>
                  )}
                  …
                </>
              )}
              {step.kind === 'contributing' &&
                'Adding your randomness. Keep this page open until it finishes.'}
              {step.kind === 'uploading' && 'Sending the new file to be checked…'}
              {step.kind === 'failed' && step.message}
            </span>
          </p>

          {step.kind === 'done' && (
            <section className="ceremony__done">
              <h2>Thank you. Your contribution is #{step.index}.</h2>
              <p>
                This is your contribution hash. Post it somewhere you control (a signed message, a
                post) so anyone can check it appears in the final key.
              </p>
              <pre className="ceremony__hash">{groupHash(step.hash)}</pre>
              <button
                type="button"
                className="chip ceremony__copy"
                onClick={() => {
                  void copyText(step.hash).then(setCopied);
                }}
              >
                <span key={copied ? 'copied' : 'copy'}>{copied ? 'Copied' : 'Copy hash'}</span>
              </button>
            </section>
          )}

          <section className="ceremony__list" aria-busy={!status && !loadError}>
            <h2>
              Contributions so far
              {status && (
                <>
                  {' ('}
                  <RollingNumber value={String(status.contributions.length)} />)
                </>
              )}
            </h2>
            {loadError && <p>{loadError}</p>}
            {!status && !loadError && (
              <ol className="ceremony__skeleton" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <li key={i}>
                    <span className="skel" />
                    <span className="skel skel--sm" />
                  </li>
                ))}
              </ol>
            )}
            {status && status.contributions.length === 0 && <p>None yet. Be the first.</p>}
            {status && status.contributions.length > 0 && (
              <ol>
                {status.contributions.map((c, i) => (
                  <li key={c.index} style={{ '--i': Math.min(i, 8) } as CSSProperties}>
                    <span className="ceremony__who">
                      #{c.index} {c.name}
                    </span>
                    <code>{c.hash.slice(0, 16)}…</code>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      <div className="prose ceremony__foot">
        <p>
          Everything is public and checkable: the instructions, the frozen circuit and the
          transcript are at{' '}
          <a
            href="https://github.com/moor-cash/moorcash-ceremony"
            target="_blank"
            rel="noopener noreferrer"
          >
            github.com/moor-cash/moorcash-ceremony
          </a>
          .
        </p>
      </div>
    </article>
  );
}
