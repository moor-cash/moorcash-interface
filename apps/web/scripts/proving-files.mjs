// Puts the proving files into public/proving, cut into parts small enough for Cloudflare Pages (25 MiB per file):
// the witness generator from this repository and the ceremony's final key from its public release. Pass a path to a
// key you already have to skip the 84 MB download. Both are checked against proving/files.json before anything is
// written, and the app checks them again after it has fetched them. Each part is written as it is and gzipped: people
// download the gzipped ones, less than half the size, unless their browser cannot unpack them.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const say = (line) => process.stdout.write(`${line}\n`);
const web = new URL('..', import.meta.url);
const files = JSON.parse(await readFile(new URL('proving/files.json', web), 'utf8'));
const out = new URL('public/proving/', web);

function check(bytes, file) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== file.size || sha256 !== file.sha256)
    throw new Error(`${file.name} is not the expected file (SHA-256 ${sha256})`);
  return bytes;
}

async function download(url) {
  say(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not download ${url} (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

const keyPath = process.argv[2];
const wasm = check(await readFile(new URL(`proving/${files.wasm.name}`, web)), files.wasm);
const zkey = check(
  keyPath ? await readFile(keyPath) : await download(files.zkey.source),
  files.zkey,
);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [file, bytes] of [
  [files.wasm, wasm],
  [files.zkey, zkey],
]) {
  const parts = Math.ceil(file.size / files.partSize);
  let packed = 0;
  for (let i = 0; i < parts; i++) {
    const part = bytes.subarray(i * files.partSize, (i + 1) * files.partSize);
    const gzipped = gzipSync(part, { level: 9 });
    packed += gzipped.length;
    const name = `${file.sha256.slice(0, 8)}-${file.name}`;
    await writeFile(new URL(`${name}.${i}`, out), part);
    await writeFile(new URL(`${name}.gz.${i}`, out), gzipped);
  }
  say(
    `${file.name}: ${parts} part${parts === 1 ? '' : 's'}, ${(packed / 1e6).toFixed(1)} MB gzipped`,
  );
}
say(`Written to ${fileURLToPath(out)}`);
