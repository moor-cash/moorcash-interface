/**
 * Quoting the term keeps the question grammatical for any term: singular or plural, with or without an article, and
 * whatever punctuation closes the sentence it was cut from.
 */
export function termLabel(term: string): string {
  const clean = term.trim().replace(/[\s.,;:!?]+$/, '');
  return `What does “${clean}” mean?`;
}
