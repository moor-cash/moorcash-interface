import { worst } from './check';
import { DAY, DAYS_SHOWN, MINUTE, uptime, type Day } from './history';
import { LINES, PARTS, type Line, type Result } from './parts';
import type { Incident, Records } from './store';
import { date, dateOfDay, lasted, minutes, percent, span, time } from './words';

/** Checks come every minute; after this long without one, the page stops vouching for what it shows. */
const LATE_MS = 5 * MINUTE;

/** Above this share of a day being down makes it red, not amber, and being on backup starts to colour it. */
const MUCH = 0.05;

type Tone = Result | 'unknown';

const STATE_WORDS: Record<Tone, string> = {
  up: 'Operational',
  backup: 'On backup',
  down: 'Down',
  unknown: 'No checks yet',
};

const ICONS: Record<Tone, string> = {
  up: '<path d="M7.5 12.4l3 3 6-6.4"/>',
  backup: '<path d="M12 7.2v5.6M12 16.6v.1"/>',
  down: '<path d="M8.6 8.6l6.8 6.8m0-6.8l-6.8 6.8"/>',
  unknown: '<path d="M8 12h8"/>',
};
const icon = (tone: Tone, size: number) =>
  `<svg class="mark mark--${tone}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12"/>${ICONS[tone]}</svg>`;

/** The days of several parts as one: each day is the worst of them. */
export function together(parts: Day[][]): Day[] {
  const byDay = new Map<number, Day>();
  for (const d of parts.flat()) {
    const other = byDay.get(d.day);
    byDay.set(d.day, {
      day: d.day,
      checks: Math.max(d.checks, other?.checks ?? 0),
      backup: Math.max(d.backup, other?.backup ?? 0),
      down: Math.max(d.down, other?.down ?? 0),
    });
  }
  return [...byDay.values()];
}

const dayTone = ({ checks, backup, down }: Day) => {
  if (down > checks * MUCH) return 'down';
  return down > 0 || backup > checks * MUCH ? 'backup' : 'up';
};

function dayWords({ backup, down }: Day): string {
  const words = [
    down > 0 && `down for ${minutes(down)}`,
    backup > 0 && `on backup for ${minutes(backup)}`,
  ].filter(Boolean);
  return words.length > 0 ? words.join(', ') : 'no downtime';
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function strip(days: Day[], share: number | null, today: number): string {
  const known = new Map(days.map((d) => [d.day, d]));
  const bars = Array.from({ length: DAYS_SHOWN }, (_, i) => {
    const day = today - DAYS_SHOWN + 1 + i;
    const d = known.get(day);
    return `<i${d ? ` class="${dayTone(d)}"` : ''} data-day="${dateOfDay(day)}" data-note="${d ? capital(dayWords(d)) : 'No checks'}"></i>`;
  });
  const first = Math.min(...days.map((d) => d.day));
  const period = () =>
    first > today - DAYS_SHOWN + 1 ? `since ${dateOfDay(first)}` : `over ${DAYS_SHOWN} days`;
  const figure = share === null ? 'No checks yet' : `${percent(share)} uptime ${period()}`;
  const trouble = days
    .filter((d) => d.down > 0 || d.backup > 0)
    .map((d) => `${dateOfDay(d.day)}: ${dayWords(d)}.`);
  return `<div class="days" role="img" aria-label="${[`${figure}.`, ...trouble].join(' ')}">${bars.join('')}</div>
<p class="scale" aria-hidden="true"><span><span class="wide">60</span><span class="narrow">30</span> days ago</span><span>${figure}</span><span>Today</span></p>`;
}

function lineRow({ name, parts }: Line, histories: Records['histories'], today: number): string {
  const known = parts.flatMap(({ id }) => histories.get(id) ?? []);
  const shares = known.flatMap(({ days }) => uptime(days) ?? []);
  const share = shares.length > 0 ? shares.reduce((a, b) => a + b, 0) / shares.length : null;
  const tone: Tone = known.length > 0 ? worst(known.map(({ state }) => state)) : 'unknown';
  const down = known.filter(({ state }) => state === 'down').length;
  const words =
    down > 0 && parts.length > 1 ? `${down} of ${parts.length} down` : STATE_WORDS[tone];
  return `<section class="line"><div class="line__head"><h2>${name}</h2><span class="state state--${tone}">${words}</span></div>
${strip(together(known.map(({ days }) => days)), share, today)}</section>`;
}

/** The state of everything in one word and one sentence; `unknown` when the checks have not run or have stopped. */
export function summary(histories: Records['histories'], now: number) {
  const seen = PARTS.flatMap((part) => {
    const history = histories.get(part.id);
    return history ? [{ part, history }] : [];
  });
  const inState = (state: Result) =>
    seen.filter(({ history }) => history.state === state).map(({ part }) => part.name);

  if (seen.length === 0)
    return {
      tone: 'unknown',
      title: 'The first check has not run yet',
      text: 'It takes a minute.',
    };
  const last = Math.max(...seen.map(({ history }) => history.checkedAt));
  const checked = `Last checked at ${time(last)} UTC.`;
  if (now - last > LATE_MS)
    return {
      tone: 'unknown',
      title: 'The checks have stopped',
      text: `The last one was on ${date(last)} at ${time(last)} UTC, so what you see below may be out of date.`,
    };
  const down = inState('down');
  if (down.length > 0)
    return {
      tone: 'down',
      title: down.length === 1 ? `${down[0]} down` : `${down.length} systems down`,
      text: down.length === 1 ? checked : `${down.join(', ')}. ${checked}`,
    };
  const backup = inState('backup');
  if (backup.length > 0)
    return {
      tone: 'backup',
      title: 'Everything works, partly on backup nodes',
      text: `${backup.join(', ')}: loading can take longer than usual. ${checked}`,
    };
  return { tone: 'up', title: 'All systems operational', text: checked };
}

function incidentRow({ part, started, ended }: Incident, now: number): string {
  const known = PARTS.find(({ id }) => id === part);
  if (!known) return '';
  const { name } = known;
  const words =
    ended === null
      ? {
          title: `${name} down`,
          text: `Since ${date(started)}, ${time(started)} UTC, for ${lasted(started, now)} so far.`,
        }
      : { title: `${name} down for ${lasted(started, ended)}`, text: `${span(started, ended)}.` };
  return `<li>${icon(ended === null ? 'down' : 'up', 20)}<div><h3>${words.title}</h3><p>${words.text}</p></div></li>`;
}

export function page({ histories, incidents }: Records, now: number): string {
  const { tone, title, text } = summary(histories, now);
  const today = Math.floor(now / DAY);
  const rows = incidents.map((incident) => incidentRow(incident, now)).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Moor status</title>
<meta name="description" content="Whether Moor's contracts, its networks, its relayer, its app and its website are working right now, and how they did over the last 60 days.">
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
<script src="/status.js" defer></script>
</head>
<body>
<header class="top"><a class="top__logo" href="https://moor.cash/" aria-label="Moor"><img src="/logo.svg" width="32" height="32" alt=""></a><span class="top__name">Status</span></header>
<main id="status">
<section class="now now--${tone}">${icon(tone as Tone, 40)}<div><h1>${title}</h1><p>${text}</p></div></section>
<div class="lines">${LINES.map((line) => lineRow(line, histories, today)).join('\n')}</div>
${rows && `<section class="incidents"><h2>Incidents</h2><ul>${rows}</ul></section>`}
</main>
<div class="tip" id="tip" aria-hidden="true"><b></b><span></span></div>
</body>
</html>
`;
}
