import { AnimatePresence, m } from 'motion/react';
import { usePopover } from '../lib/hooks';
import { DURATION, EASE_OUT, SPRING } from '../lib/motion';
import { Term } from './InfoTip';
import { Reveal } from './Presence';
import { useSession } from '../lib/session';
import { NO_PROTECTION } from '../lib/market';

const STEPS = [0.001, 0.003, 0.005, 0.01, 0.02, 0.03, 0.05, NO_PROTECTION];
const PICKS = [0.001, 0.005, 0.01, 0.03];
/** The session's starting value; the trigger is highlighted once someone moves away from it. */
const DEFAULT = 0.005;
/** Above this the swap can fill at a price most people would not accept. */
const RISKY = 0.03;
const label = (v: number) => (v >= NO_PROTECTION ? 'Off' : `${+(v * 100).toFixed(2)}%`);

/** How far the price may move against a swap before it stops; lives by the tabs, where trades are set up. */
export function PriceProtection() {
  const { settings, setSettings } = useSession();
  const { open, setOpen, root, trigger } = usePopover();
  const value = settings.slippage;
  const off = value >= NO_PROTECTION;
  const risky = value > RISKY;
  const index = Math.max(
    0,
    STEPS.findIndex((s) => s >= value),
  );
  const fill = `${(index / (STEPS.length - 1)) * 100}%`;

  return (
    <div className="pp" ref={root}>
      <button
        type="button"
        className="pp__btn"
        ref={trigger}
        data-custom={value !== DEFAULT ? '' : undefined}
        data-risky={risky ? '' : undefined}
        aria-expanded={open}
        aria-label={`Price protection: ${label(value)}`}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path
            d="M4 6h7M15 6h1M4 14h1M9 14h7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="13" cy="6" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="7" cy="14" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        <span>{label(value)}</span>
      </button>
      <AnimatePresence>
        {open && (
          <m.div
            className="pp__panel"
            role="dialog"
            aria-label="Price protection"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, transition: { duration: DURATION.fast, ease: EASE_OUT } }}
            transition={SPRING.snappy}
          >
            <div className="pp__head">
              <h3>
                <Term tip="Often called slippage tolerance. The swap sets the least it must return; if the price moves past this limit before it lands, it stops instead of filling at a worse price.">
                  Price protection
                </Term>
              </h3>
              <b data-risky={risky ? '' : undefined}>{label(value)}</b>
            </div>
            <p>
              How far the price can move against you before the swap stops. Set it too low and the
              swap may not go through.
            </p>
            <input
              className="pp__range"
              type="range"
              min={0}
              max={STEPS.length - 1}
              step={1}
              value={index}
              data-choice
              aria-label="Price protection"
              aria-valuetext={off ? 'Off' : label(value)}
              style={{ ['--fill' as string]: fill }}
              onChange={(e) => setSettings({ slippage: STEPS[+e.target.value] ?? NO_PROTECTION })}
            />
            <div className="pp__chips" role="group" aria-label="Quick picks">
              {PICKS.map((v) => (
                <button
                  key={v}
                  type="button"
                  className="chip"
                  aria-pressed={value === v}
                  onClick={() => setSettings({ slippage: v })}
                >
                  {value === v && (
                    <m.span
                      className="pp__thumb"
                      layoutId="pp-pick"
                      transition={SPRING.snappy}
                      aria-hidden="true"
                    />
                  )}
                  {label(v)}
                </button>
              ))}
            </div>
            <Reveal show={risky} gap={10}>
              <p className="pp__warn" role="status">
                {off
                  ? 'With protection off, the swap can fill at any price.'
                  : `At ${label(value)} the swap can fill well below the quote.`}
              </p>
            </Reveal>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
