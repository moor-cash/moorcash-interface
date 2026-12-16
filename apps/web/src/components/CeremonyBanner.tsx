import { useState } from 'react';

import { CEREMONY_URL } from '../lib/ceremony';
import { Link } from './Link';
import { Reveal } from './Presence';

const HIDDEN_KEY = 'moor.ceremonyBannerHidden';

const wasHidden = () => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Points people to the ceremony while it is open (VITE_MOOR_CEREMONY_URL set); hidden for good once dismissed. */
export function CeremonyBanner() {
  const [hidden, setHidden] = useState(wasHidden);
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      // Storage blocked: hidden for this visit only.
    }
  };
  return (
    <Reveal show={!!CEREMONY_URL && !hidden}>
      <div className="netbar netbar--info" role="status">
        <p>
          The setup ceremony is open. Add your randomness from this browser; it takes a few minutes.
        </p>
        <Link className="chip chip--solid" href="/ceremony">
          Take part
        </Link>
        <button type="button" className="chip" onClick={hide} aria-label="Hide the ceremony notice">
          Hide
        </button>
      </div>
    </Reveal>
  );
}
