/** Why a request was refused. */
export type Refusal = 'invalid' | 'work' | 'full' | 'busy' | 'missing' | 'origin' | 'failed';

export const STATUS: Record<Refusal, number> = {
  invalid: 400,
  work: 400,
  origin: 403,
  missing: 404,
  busy: 429,
  failed: 500,
  full: 507,
};

export class Refused extends Error {
  constructor(readonly code: Refusal) {
    super(code);
  }
}
