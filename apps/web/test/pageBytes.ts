/**
 * The browser's own copies are of the page's own kind. Under jsdom they come from outside it, and what was stored would
 * not be known as bytes when read again.
 */
function copyOf(value: unknown): unknown {
  if (value instanceof Uint8Array) return value.slice();
  if (Array.isArray(value)) return value.map(copyOf);
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([name, v]) => [name, copyOf(v)]));
  return structuredCloneOf(value);
}
const structuredCloneOf = globalThis.structuredClone;
globalThis.structuredClone = copyOf as typeof structuredClone;
