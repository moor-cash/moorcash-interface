import '@fontsource/michroma/latin-400.css';
import './slogan.css';

import { useEffect, useRef } from 'react';

import { useLive } from '../motion';
import { inkSlogan } from './sloganInk';

const WORDS = ['Money', 'Onchain', 'Origin', 'Redacted'];

/** The line over the globe. It moves only while it is on screen. */
export function Slogan({ id }: { id: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  const ink = useRef<ReturnType<typeof inkSlogan> | null>(null);
  const live = useLive(title, 0);

  useEffect(() => {
    const el = title.current;
    if (!el) return;
    const drawn = inkSlogan(el, [...el.querySelectorAll('span')]);
    ink.current = drawn;
    return () => {
      ink.current = null;
      drawn.remove();
    };
  }, []);

  useEffect(() => (live ? ink.current?.run() : undefined), [live]);

  return (
    <h2
      ref={title}
      id={id}
      className="slogan"
      aria-label="Money Onchain, Origin Redacted"
      translate="no"
    >
      {WORDS.map((word) => (
        <span key={word} className="slogan__word">
          {word}
        </span>
      ))}
    </h2>
  );
}
