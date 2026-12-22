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
