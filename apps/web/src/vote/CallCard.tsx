import { useState } from 'react';
import { ArrowRightLinear } from '../components/icons';

import { Mark } from '../components/Mark';
import { Reveal } from '../components/Presence';
import {
  RULE_BOUNDS,
  RULE_LABEL,
  ruleText,
  type DecodedCall,
  type LiveGov,
  type RuleField,
} from '../lib/governance';
import { ShortWho, Who } from './names';

function RawData({ data }: { data: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="vlinkbtn"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide data' : 'Show data'}
      </button>
      <Reveal show={open}>
        <pre className="vcall__raw">{data}</pre>
      </Reveal>
    </>
  );
}

/** One call of a proposal in plain words, exactly as voters see it. Nothing here runs or simulates the call. */
export function CallCard({
  call,
  index,
  total,
  live,
}: {
  call: DecodedCall;
  index: number;
  total: number;
  live: Pick<LiveGov, 'config' | 'parameters' | 'targets'>;
}) {
  const chain = live.config.chain;
  const head = <p className="vcall__count">{`Change ${index + 1} of ${total}`}</p>;

  if (call.kind === 'upgrade') {
    const known = live.targets.find((t) => t.address.toLowerCase() === call.target.toLowerCase());
    const current = known?.implementation ?? null;
    return (
      <article
        className={known ? 'vcall' : 'vcall tint--amber'}
        data-tone={known ? undefined : 'warn'}
      >
        {head}
        <h3 className="vcall__title">
          {known ? (
            `Replace the ${known.label} logic`
          ) : (
            <>
              Replace the logic of <ShortWho address={call.target} />
            </>
          )}
        </h3>
        {!known && (
          <p className="vcall__warn">
            <Mark tone="warn" chip={24} />
            This app doesn’t recognize this contract as one Moor governs.
          </p>
        )}
        <div className="vcall__diff">
          <div>
            <span className="vcall__k">Now</span>
            {current ? (
              <Who address={current} chain={chain} />
            ) : (
              <span className="vcall__muted">Not read</span>
            )}
          </div>
          <ArrowRightLinear size={16} className="vcall__arrow" aria-hidden="true" />
          <div>
            <span className="vcall__k">New</span>
            <Who address={call.implementation} chain={chain} />
          </div>
        </div>
        {call.setup && (
          <div className="vcall__setup">
            <p>Also runs a setup call ({(call.setup.length - 2) / 2} bytes)</p>
            <RawData data={call.setup} />
          </div>
        )}
        <p className="vcall__foot">
          Check that the new code is verified on the explorer before you vote.
        </p>
      </article>
    );
  }

  if (call.kind === 'rules') {
    const fields = Object.keys(RULE_BOUNDS) as RuleField[];
    return (
      <article className="vcall">
        {head}
        <h3 className="vcall__title">Change the voting rules</h3>
        <table className="vrules">
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col">Now</th>
              <th scope="col">New</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => {
              const changed = live.parameters[f] !== call.parameters[f];
              return (
                <tr key={f} data-changed={changed || undefined}>
                  <th scope="row">{RULE_LABEL[f]}</th>
                  <td>{ruleText(live.parameters, f)}</td>
                  <td>{ruleText(call.parameters, f)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </article>
    );
  }

  if (call.kind === 'token') {
    return (
      <article className="vcall tint--amber" data-tone="warn">
        {head}
        <h3 className="vcall__title">
          Change the voting token to <Who address={call.token} chain={chain} />
        </h3>
        <p className="vcall__warn">
          <Mark tone="warn" chip={24} />
          Tokens locked under the current token stay unlockable.
        </p>
      </article>
    );
  }

  return (
    <article className="vcall tint--amber" data-tone="warn">
      {head}
      <h3 className="vcall__title">
        Call to <Who address={call.target} chain={chain} />, a contract this app doesn’t recognize
      </h3>
      <p className="vcall__warn">
        <Mark tone="warn" chip={24} />
        Function selector <code>{call.selector}</code>. Read the data before you vote.
      </p>
      <RawData data={call.data} />
    </article>
  );
}
