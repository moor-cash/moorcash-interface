import { groupRoot } from '../../../packages/shielded/src/note-tree';

export const fromBase64 = (text: unknown) => Uint8Array.from(Buffer.from(text as string, 'base64'));

/** 32 bytes, little-endian, as nodes of the tree are kept. */
export const nodeBytes = (value: bigint) =>
  Uint8Array.from(Buffer.from(value.toString(16).padStart(64, '0'), 'hex').reverse());

/** The root the app's own tree has for each full group of these leaves. */
export function groupRoots(
  leaves: readonly bigint[],
  parents: Parameters<typeof groupRoot>[1],
): Promise<Uint8Array[]> {
  const count = Math.floor(leaves.length / 1_024);
  return Promise.all(
    Array.from({ length: count }, (_, i) => {
      const own = leaves.slice(i * 1_024, (i + 1) * 1_024);
      return groupRoot(Uint8Array.from(own.flatMap((leaf) => [...nodeBytes(leaf)])), parents);
    }),
  );
}
