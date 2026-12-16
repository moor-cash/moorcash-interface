import { CheckCircle, XCircle } from '@phosphor-icons/react';
import { useEffect, useId, useRef, type Ref } from 'react';

import { Reveal, Swap } from '../components/Presence';
import { hostOf } from '../lib/relayers';
import { PROBE_FAILED } from '../lib/relayerUrl';
import { PROBE_IDLE_MS, type UrlCheck } from './hooks';

/** The relayer URL field with its checks shown one line at a time under it. */
export function UrlField({
  value,
  onChange,
  check,
  disabled,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  check: UrlCheck;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (idle.current) clearTimeout(idle.current);
    },
    [],
  );
  const host = hostOf(value);
  const { probe } = check;
  return (
    <div className="rl-url">
      <label className="vfield" htmlFor={`${id}-url`}>
        <span className="vfield__label">Relayer URL</span>
        <span className="vfield__box" data-bad={check.problem ? '' : undefined}>
          <input
            ref={inputRef}
            id={`${id}-url`}
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="https://relay.example.org"
            value={value}
            disabled={disabled}
            onChange={(e) => {
              if (idle.current) clearTimeout(idle.current);
              onChange(e.target.value.trim());
            }}
            onBlur={() => {
              if (!check.ready || probe.kind !== 'idle') return;
              idle.current = setTimeout(check.check, PROBE_IDLE_MS);
            }}
          />
        </span>
        <span className="vfield__hint">
          Clients send proofs here and read your fees from{' '}
          {host ? `${value.replace(/\/+$/, '')}/fees` : 'this address plus /fees'}.
        </span>
      </label>
      <Reveal show={!!check.problem}>
        <p className="verr" role="alert">
          {check.problem}
        </p>
      </Reveal>
      <Reveal show={!!check.warning}>
        <p className="rl-warn">{check.warning}</p>
      </Reveal>
      <Reveal show={check.ready}>
        <div className="rl-probe">
          <button
            type="button"
            className="vlinkbtn"
            disabled={disabled || probe.kind === 'checking'}
            onClick={check.check}
          >
            Check {host ?? 'it'}/fees
          </button>
          <Swap k={probe.kind} y={3} className="rl-probe__result">
            {probe.kind === 'checking' ? (
              <span className="rl-probe__line">
                <span className="spin spin--xs" aria-hidden="true" />
                Checking…
              </span>
            ) : probe.kind === 'ok' ? (
              <span className="rl-probe__line rl-probe__line--ok" role="status">
                <CheckCircle size={16} className="ic--ok" aria-hidden="true" />
                {probe.text}
              </span>
            ) : probe.kind === 'fail' ? (
              <span className="rl-probe__line rl-probe__line--fail" role="status">
                <XCircle size={16} className="ic--no" aria-hidden="true" />
                {PROBE_FAILED}
              </span>
            ) : (
              <span />
            )}
          </Swap>
          <Reveal show={probe.kind === 'fail'}>
            <details className="rl-causes">
              <summary>Common causes</summary>
              <ul>
                <li>The address isn&apos;t https.</li>
                <li>
                  The reply lacks <code>Access-Control-Allow-Origin: *</code>.
                </li>
                <li>It redirects. The app refuses redirects.</li>
                <li>The reply is over 16 KB.</li>
                <li>The JSON isn&apos;t version 1 of the fee list.</li>
              </ul>
            </details>
          </Reveal>
        </div>
      </Reveal>
    </div>
  );
}
