import { createContext } from 'react';

/** Opens the connect-wallet sheet; provided by the app shell so any primary button can lead there. */
export const OpenConnect = createContext<(() => void) | null>(null);
