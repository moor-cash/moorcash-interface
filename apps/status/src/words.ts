import { DAY, MINUTE } from './history';

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const TIME = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

export const date = (at: number) => DATE.format(at);
export const time = (at: number) => TIME.format(at);
export const dateOfDay = (day: number) => date(day * DAY);

/** 'Dec 25, 14:02 to 14:08 UTC', with the second date only when it is another day. */
export const span = (from: number, to: number) =>
  `${date(from)}, ${time(from)} to ${date(from) === date(to) ? '' : `${date(to)}, `}${time(to)} UTC`;

/** '6 min', '2 h', '2 h 5 min'. */
export function minutes(count: number): string {
  const hours = Math.floor(count / 60);
  const rest = count % 60;
  return [hours > 0 && `${hours} h`, (rest > 0 || hours === 0) && `${rest} min`]
    .filter(Boolean)
    .join(' ');
}

export const lasted = (from: number, to: number) =>
  minutes(Math.max(1, Math.round((to - from) / MINUTE)));

/** Rounded down, so a part that was down for a minute never reads 100%. */
export const percent = (share: number) => `${Math.floor(share * 10_000) / 100}%`;
