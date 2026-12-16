import { useCallback, useEffect, useRef, useState } from 'react';

/** Shared open state for the header menus, so opening one closes the other. */
export function useMenuBar() {
  const [open, setOpenNow] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const setOpen = useCallback((id: string | null) => {
    window.clearTimeout(timer.current);
    setOpenNow(id);
  }, []);
  const schedule = useCallback((id: string | null, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpenNow(id), ms);
  }, []);
  return { open, setOpen, schedule };
}

export type MenuBar = ReturnType<typeof useMenuBar>;
