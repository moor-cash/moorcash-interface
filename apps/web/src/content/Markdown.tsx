import type { ReactNode } from 'react';

import { CopyChip } from '../components/CopyChip';
import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import type { Block } from './parse';

// Code spans come first so their contents are never read as bold or links.
const INLINE =
  /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https:\/\/[^\s)`]+[^\s).,;:`])/g;

// A quote that tells the reader not to do something is a caution; any other quote is a pointer.
const CAUTION = /\b(do not|not live|never)\b/i;
const isCaution = (text: string) => CAUTION.test(text);

// The sources are typed with straight apostrophes; the page sets them curly, as the rest of the site does. Code spans
// and URLs are matched before this runs, so their characters are kept as written.
const typeset = (plain: string) => plain.replace(/(?<=\p{L})'(?=\p{L})/gu, '’');

export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index;
    if (at > last) out.push(typeset(text.slice(last, at)));
    const [, code, bold, label, href, bare] = m;
    if (code !== undefined) out.push(<code key={at}>{code}</code>);
    else if (bold !== undefined)
      out.push(
        <strong key={at}>
          <Inline text={bold} />
        </strong>,
      );
    else if (label !== undefined && href !== undefined)
      out.push(
        <Link key={at} href={href}>
          <Inline text={label} />
        </Link>,
      );
    else if (bare !== undefined)
      out.push(
        <Link key={at} href={bare}>
          {bare.slice('https://'.length)}
        </Link>,
      );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(typeset(text.slice(last)));
  return <>{out}</>;
}

/** Long all-caps legal clauses are set in small caps, so they stay readable without losing their emphasis. */
const isShouting = (text: string) =>
  text.length > 80 && text === text.toUpperCase() && /[A-Z]/.test(text);

/** A column of figures (or "None") reads as a ledger: right-aligned, tabular, kept on one line. */
const FIGURE = /^(none|[$€]?[\d.,]+\s?%?)$/i;
const figureColumns = (rows: string[][]) =>
  new Set(
    (rows[0] ?? [])
      .map((_, j) => j)
      .filter((j) => j > 0 && rows.every((row) => FIGURE.test((row[j] ?? '').trim()))),
  );

const LANGUAGES: Record<string, string> = { sh: 'Terminal', ts: 'TypeScript', js: 'JavaScript' };

export function Markdown({ blocks }: { blocks: Block[] }) {
  return blocks.map((block, i) => {
    switch (block.type) {
      case 'heading': {
        const Tag = `h${Math.min(Math.max(block.level, 2), 6)}` as 'h2';
        return (
          <Tag key={i} id={block.id}>
            <Inline text={block.text} />
          </Tag>
        );
      }
      case 'paragraph':
        return (
          <p key={i} className={isShouting(block.text) ? 'md-caps' : undefined}>
            <Inline text={block.text} />
          </p>
        );
      case 'list': {
        const Tag = block.ordered ? 'ol' : 'ul';
        return (
          <Tag key={i} className={isShouting(block.items.join(' ')) ? 'md-caps' : undefined}>
            {block.items.map((item, j) => (
              <li key={j}>
                <Inline text={item} />
              </li>
            ))}
          </Tag>
        );
      }
      case 'quote': {
        const caution = isCaution(block.text);
        return (
          <aside key={i} className={`md-callout tint${caution ? ' tint--amber' : ''}`}>
            <Mark tone={caution ? 'warn' : 'info'} chip={24} />
            <p>
              <Inline text={block.text} />
            </p>
          </aside>
        );
      }
      case 'code': {
        const label = LANGUAGES[block.language] ?? 'Code';
        const command = block.language === 'sh';
        return (
          <figure key={i} className="md-code">
            <figcaption>
              {label}
              <CopyChip what="Code" text={block.text} />
            </figcaption>
            {/* Commands wrap; code scrolls sideways, so the keyboard has to reach it. */}
            {command ? (
              <pre className="md-code__wrap">
                <code>{block.text}</code>
              </pre>
            ) : (
              <pre role="group" aria-label={label} tabIndex={0}>
                <code>{block.text}</code>
              </pre>
            )}
          </figure>
        );
      }
      case 'table': {
        const figures = figureColumns(block.rows);
        return (
          <div key={i} className="md-table" role="region" aria-label="Table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {block.head.map((c, j) => (
                    <th key={j} scope="col" className={figures.has(j) ? 'md-fig' : undefined}>
                      <Inline text={c} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((c, j) => (
                      <td key={j} className={figures.has(j) ? 'md-fig' : undefined}>
                        <Inline text={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
    }
  });
}
