import { provingFiles } from './provingFiles';

/** Where the proving files are served, without a trailing slash: a folder of this site or another https host. */
const base = (() => {
  const v: unknown = import.meta.env.VITE_MOOR_PROVING_URL;
  return typeof v === 'string' && /^(https:\/\/|\/(?![\\/]))\S+$/.test(v.trim())
    ? v.trim().replace(/\/+$/, '')
    : null;
})();

/** The files a release proves with; null in a build that names no place for them, and then no pool opens. */
export const RELEASED_PROVING = base === null ? null : provingFiles(base);

/** Served by the dev server from the circuit build, with the UNSAFE test key. */
export const DEV_PROVING = {
  wasm: '/__moor/proving/joinsplit.wasm',
  zkey: '/__moor/proving/joinsplit.zkey',
};
