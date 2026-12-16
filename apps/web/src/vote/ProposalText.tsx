import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { AutoHeight } from '../components/AutoHeight';

/**
 * A proposal's description is written by whoever proposed it, so it is shown as plain text: paragraphs, `-` lists,
 * `#` headings and https links only (no other scheme, no HTML). Links open in a new tab with no opener, no referrer
 * and no follow.
 */
const LINK =
  /\[([^\]\n]{1,200})\]\((https:\/\/[^\s)]{1,500})\)|(https:\/\/[^\s)<>"']{1,500}[^\s).,;:<>"'])/g;

function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const href = m[2] ?? m[3] ?? '';
    out.push(
      <a key={m.index} href={href} target="_blank" rel="noopener noreferrer nofollow">
        {m[1] ?? href.slice('https://'.length)}
      </a>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function blocks(text: string): ReactNode[] {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk, i) => {
      const lines = chunk.split('\n');
      if (lines.every((l) => /^\s*[-*]\s+/.test(l)))
        return (
          <ul key={i}>
            {lines.map((l, j) => (
              <li key={j}>
                <Inline text={l.replace(/^\s*[-*]\s+/, '')} />
              </li>
            ))}
          </ul>
        );
      const heading = /^#{1,6}\s+(.*)$/.exec(chunk);
      if (heading && lines.length === 1) return <h3 key={i}>{heading[1]}</h3>;
      return (
        <p key={i}>
          {lines.map((l, j) => (
            <span key={j}>
              {j > 0 && <br />}
              <Inline text={l} />
            </span>
          ))}
        </p>
      );
    });
}

const FOLD_PX = 480;

/** The description; a long one folds at 480px with "Show all", and the height eases open. */
export function ProposalText({ text }: { text: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [all, setAll] = useState(false);
  useLayoutEffect(() => {
    const el = inner.current;
    if (el) setLong(el.scrollHeight > FOLD_PX + 40);
  }, [text]);
  if (!text.trim()) return <p className="vdesc__empty">The proposer left no description.</p>;
  const folded = long && !all;
  return (
    <div className="vdesc">
      <AutoHeight>
        <div
          ref={inner}
          className="vdesc__text prose"
          data-folded={folded || undefined}
          style={folded ? { maxHeight: FOLD_PX, overflow: 'hidden' } : undefined}
        >
          {blocks(text)}
        </div>
      </AutoHeight>
      {long && (
        <button type="button" className="vlinkbtn" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Show all'}
        </button>
      )}
    </div>
  );
}
