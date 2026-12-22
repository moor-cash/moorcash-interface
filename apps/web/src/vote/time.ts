const utcFmt = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

/** "Dec 17, 2026, 14:05 UTC": vote deadlines are chain time, so they read the same for every voter. */
export const utcDateTimeText = (unix: number) => `${utcFmt.format(new Date(unix * 1000))} UTC`;
