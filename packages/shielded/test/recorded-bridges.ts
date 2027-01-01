import { readFileSync } from 'node:fs';

/** An answer a bridge gave on 2027-01-01 to throwaway addresses. */
export interface Recorded {
  sender: string;
  receiver: string;
  answer: unknown;
}
export const recorded = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/bridges/${name}.json`, import.meta.url), 'utf8'),
  ) as Recorded;

export const inside = (answer: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((x, key) => (x as Record<string, unknown>)[key], answer);
export const text = (answer: unknown, path: string) => String(inside(answer, path));

/** The same answer with something else in one place. */
export const changed = (answer: unknown, path: string, value: unknown): unknown => {
  const whole = { answer: structuredClone(answer) };
  const keys = ['answer', ...path.split('.')];
  const last = keys.pop()!;
  (inside(whole, keys.join('.')) as Record<string, unknown>)[last] = value;
  return whole.answer;
};
