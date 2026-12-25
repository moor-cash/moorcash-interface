/** What a username may look like (ADR-0059). Apart from the signing, so a form can use it without the curve code. */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

export type UsernameProblem = 'short' | 'long' | 'start' | 'characters' | 'dots';

/** What is typed, as a name: an @ in front and capital letters are forgiven. */
export const cleanUsername = (typed: string) => typed.trim().replace(/^@/, '').toLowerCase();

/** Why a cleaned name cannot be used, or null when it can. */
export function usernameProblem(name: string): UsernameProblem | null {
  if (!/^[a-z0-9.]*$/.test(name)) return 'characters';
  if (name !== '' && !/^[a-z]/.test(name)) return 'start';
  if (name.length > USERNAME_MAX) return 'long';
  if (name.includes('..') || name.endsWith('.')) return 'dots';
  if (name.length < USERNAME_MIN) return 'short';
  return null;
}

/**
 * The same text for two names a person could take for each other; only one of them can be registered. A wide letter
 * becomes the pair it looks like, never the other way round: that would swallow the r of "moor.news".
 */
export function usernameLook(name: string): string {
  return name
    .replaceAll('.', '')
    .replaceAll('0', 'o')
    .replace(/[1i]/g, 'l')
    .replaceAll('5', 's')
    .replaceAll('m', 'rn')
    .replaceAll('w', 'vv');
}

/** Refused wherever they appear in a name, and as a whole name. */
const RESERVED_ANYWHERE = ['moor', 'support', 'official'].map(usernameLook);
const RESERVED_WHOLE = new Set(
  [
    'admin',
    'administrator',
    'anonymous',
    'governance',
    'help',
    'helpdesk',
    'moderator',
    'none',
    'null',
    'owner',
    'pool',
    'private',
    'recovery',
    'refund',
    'relayer',
    'root',
    'security',
    'service',
    'staff',
    'system',
    'team',
    'treasury',
    'undefined',
    'unknown',
    'username',
    'verified',
    'wallet',
  ].map(usernameLook),
);

export function isReservedUsername(name: string): boolean {
  const look = usernameLook(name);
  return RESERVED_WHOLE.has(look) || RESERVED_ANYWHERE.some((word) => look.includes(word));
}
