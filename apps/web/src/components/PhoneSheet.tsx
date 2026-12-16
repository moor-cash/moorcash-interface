import { useRef } from 'react';
import { Drawer } from 'vaul';

import type { OverlayProps } from './Overlay';

export default function PhoneSheet({
  open,
  onClose,
  label,
  className,
  onEscape,
  children,
}: OverlayProps) {
  // Our triggers are plain buttons, not Drawer.Trigger, so vaul has nothing to hand focus back to on close.
  const returnFocus = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="ovl ovl--sheet" data-overlay="" />
        <Drawer.Content
          ref={content}
          className={`msheet ${className ?? ''}`}
          aria-describedby={undefined}
          data-overlay=""
          onOpenAutoFocus={() => {
            returnFocus.current = document.activeElement as HTMLElement | null;
            // vaul skips autofocus so no input pulls up the keyboard, which leaves focus behind the sheet and lets
            // Tab walk the page underneath. The sheet itself takes focus instead, so the trap holds.
            content.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            returnFocus.current?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(e) => {
            if (onEscape?.()) e.preventDefault();
          }}
        >
          <Drawer.Handle className="msheet__handle" />
          <Drawer.Title className="sr-only">{label}</Drawer.Title>
          {children}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
