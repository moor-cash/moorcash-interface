import { createContext } from 'react';

/**
 * Stand-in names for addresses, keyed lowercase. Only the example proposal provides them, so its made-up accounts
 * read as labels and never as addresses someone could look up or copy.
 */
export const AddressNames = createContext<ReadonlyMap<string, string> | null>(null);
