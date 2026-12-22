import files from '../../proving/files.json';

/**
 * The circuit's witness generator and the ceremony's final key under `base`, as `pnpm proving:files` cuts them. The
 * hashes are part of the app, so whoever serves the files cannot swap in another key. Part names carry the hash, so a
 * browser can keep them for good.
 */
export function provingFiles(base: string) {
  const split = ({ name, size, sha256 }: { name: string; size: number; sha256: string }) => ({
    parts: Array.from(
      { length: Math.ceil(size / files.partSize) },
      (_, i) => `${base}/${sha256.slice(0, 8)}-${name}.${i}`,
    ),
    size,
    sha256,
  });
  return { wasm: split(files.wasm), zkey: split(files.zkey) };
}
