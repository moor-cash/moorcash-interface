/** The first, last and current pages with the ones beside it; null stands for a gap. */
export function pageSteps(page: number, pages: number): (number | null)[] {
  const near = [1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages);
  const shown = [...new Set(near)].sort((a, b) => a - b);
  return shown.flatMap((n, i) => {
    const before = shown[i - 1];
    if (before === undefined || n - before === 1) return [n];
    // A gap of one page is as wide as the page itself, so it shows the page.
    return n - before === 2 ? [n - 1, n] : [null, n];
  });
}

/** Which page of a list is open, for the filters and order it was opened under. */
export type PageAt = { key: string; page: number };

/** One page of `rows`. Another `key`, from a new filter or order, starts again from the first page. */
export function pageOf<T>(rows: T[], size: number, at: PageAt, key: string) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = at.key === key ? Math.min(at.page, pages) : 1;
  const from = (page - 1) * size;
  const shown = rows.slice(from, from + size);
  const to = from + shown.length;
  const span = shown.length > 1 ? `${from + 1}–${to}` : `${to}`;
  return { page, pages, rows: shown, note: `${span} of ${rows.length}` };
}
