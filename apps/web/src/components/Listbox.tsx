import { useId } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { CaretDown } from '@phosphor-icons/react';
import { usePopover } from '../lib/hooks';
import { EASE_OUT, SPRING } from '../lib/motion';
import { Mark } from './Mark';

export type ListboxOption = { value: string; label: string; detail?: string };

/** A designed stand-in for a native select: same keyboard model (arrows, Home, End, Escape), drawn like the network dropdown. */
export function Listbox({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ListboxOption[];
  onChange: (value: string) => void;
}) {
  const { open, setOpen, root, trigger, pick } = usePopover();
  const labelId = useId();
  const listId = useId();
  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div
      className="lbox"
      ref={root}
      // Tabbing out closes it, as a native select would.
      onBlur={(e) => {
        if (open && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <span id={labelId} className="relayers__label">
        {label}
      </span>
      <button
        type="button"
        className="lbox__btn"
        ref={trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-labelledby={`${labelId} ${listId}-value`}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span id={`${listId}-value`} className="lbox__value">
          <span className="lbox__label">{current?.label}</span>
          {current?.detail && <span className="lbox__detail">{current.detail}</span>}
        </span>
        <CaretDown className="lbox__caret" size={12} weight="bold" aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && (
          <m.ul
            id={listId}
            className="lbox__menu"
            role="listbox"
            aria-labelledby={labelId}
            data-lenis-prevent=""
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING.snappy }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: EASE_OUT } }}
          >
            {options.map((o) => {
              const selected = o.value === current?.value;
              return (
                <li key={o.value} role="none">
                  <button
                    type="button"
                    role="option"
                    className="lbox__row"
                    data-choice
                    aria-selected={selected}
                    aria-current={selected}
                    onClick={() => {
                      pick();
                      onChange(o.value);
                    }}
                  >
                    <span className="lbox__value">
                      <span className="lbox__label">{o.label}</span>
                      {o.detail && <span className="lbox__detail">{o.detail}</span>}
                    </span>
                    {selected && <Mark tone="ok" size={16} />}
                  </button>
                </li>
              );
            })}
          </m.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
