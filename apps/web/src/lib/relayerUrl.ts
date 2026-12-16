import type { FeeDoc } from './registry';

/**
 * Checks on the URL a relayer registers, in the order the form shows them. The registry itself only checks length and
 * printable ASCII (`_checkUrl`); https and the rest are what the app needs to reach a relayer at all.
 */

export const MIN_URL_LENGTH = 1;
export const MAX_URL_LENGTH = 256;

/** Mirror of `_checkUrl`: 1 to 256 bytes, every one printable ASCII with no space (0x21 to 0x7e). */
export function passesContractRule(url: string): boolean {
  if (url.length < MIN_URL_LENGTH || url.length > MAX_URL_LENGTH) return false;
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i);
    if (c < 0x21 || c > 0x7e) return false;
  }
  return true;
}

export const URL_COPY = {
  contract: 'Use 1 to 256 characters, no spaces or accents.',
  https: 'Use an https:// address. The app only talks to relayers over https.',
  extras: 'Remove the login, ? or # part. Clients add /fees to this address.',
  same: "That's your current URL.",
  sharedHost: 'Another relayer already lists this host.',
} as const;

/**
 * The first thing wrong with `url`, as a line for under the field; null when it can be registered. An empty field has
 * no message (the button is simply disabled). `allowLocalHttp` lets http://localhost through, for the dev chain only.
 */
export function urlProblem(
  url: string,
  opts: { allowLocalHttp?: boolean; current?: string | null } = {},
): string | null {
  if (url === '') return null;
  if (!passesContractRule(url)) return URL_COPY.contract;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return URL_COPY.https;
  }
  const local =
    !!opts.allowLocalHttp &&
    u.protocol === 'http:' &&
    (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) return URL_COPY.https;
  if (u.username || u.password || url.includes('?') || url.includes('#')) return URL_COPY.extras;
  if (opts.current && url === opts.current) return URL_COPY.same;
  return null;
}

/** True when another registered relayer lists the same host: worth a warning, never a block. */
export function hostTaken(
  url: string,
  others: readonly { address: string; host: string | null }[],
  me: string | null,
): boolean {
  let host: string;
  try {
    host = new URL(url).host.toLowerCase();
  } catch {
    return false;
  }
  return others.some(
    (r) => r.host?.toLowerCase() === host && r.address.toLowerCase() !== me?.toLowerCase(),
  );
}

export const probeOk = (doc: FeeDoc) => {
  const n = Object.keys(doc).length;
  return `Your fee list answered. It quotes fees for ${n} chain${n === 1 ? '' : 's'}.`;
};

export const PROBE_FAILED =
  "Your fee list didn't answer from this browser. The app skips relayers it can't read, so you won't be picked until it does. You can still register.";
