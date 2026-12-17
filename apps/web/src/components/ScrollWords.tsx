import { Fragment, type CSSProperties } from 'react';

/**
 * A line split into words, so a section title can run in word by word when it first comes into view (enter.css).
 * Each word carries its place as --at, a share of the line from 0 to 100, so the CSS can stagger the words without
 * any per-word script. Screen readers read the line as plain text.
 */
export function ScrollWords({ text }: { text: string }) {
  const words = text.split(' ');
  return (
    <>
      {words.map((word, i) => (
        <Fragment key={`${word}-${i}`}>
          {i > 0 && ' '}
          <span className="sw" style={{ '--at': (i / words.length) * 100 } as CSSProperties}>
            {word}
          </span>
        </Fragment>
      ))}
    </>
  );
}
