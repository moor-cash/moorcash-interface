import files from '../../proving/files.json';

/**
 * The circuit's witness generator and the ceremony's final key under `base`, as `pnpm proving:files` cuts them. The
 * hashes are part of the app, so whoever serves the files cannot swap in another key. Part names carry the hash, so a
 * browser can keep them for good. The gzipped parts do not end in .gz: some servers take that name as a promise that
 * the browser unpacks the file, and the worker does it.
 */
export function provingFiles(base: string) {
  const split = ({ name, size, sha256 }: { name: string; size: number; sha256: string }) => {
    const named = (kind: string) =>
      Array.from(
        { length: Math.ceil(size / files.partSize) },
        (_, i) => `${base}/${sha256.slice(0, 8)}-${name}${kind}.${i}`,
      );
    const { partSize } = files;
    return { parts: named(''), gzipped: named('.gz'), partSize, size, sha256 };
  };
  return { wasm: split(files.wasm), zkey: split(files.zkey) };
}
