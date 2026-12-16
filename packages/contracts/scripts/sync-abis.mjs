// Copies the typed ABIs from a moorcash/moor-core checkout. moor-core owns the contracts and generates
// packages/contracts/src/index.ts from its Foundry build; this repository only keeps that file.
//
//   pnpm --filter @moor/contracts sync [path-to-moor-core]           copy the file
//   pnpm --filter @moor/contracts sync [path-to-moor-core] --check   fail if the copy is stale
//
// The path defaults to MOOR_CORE, then to a moor-core folder next to this repository.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const core = resolve(
  args.find((a) => !a.startsWith('--')) ??
    process.env.MOOR_CORE ??
    join(pkg, '..', '..', '..', 'moor-core'),
);

const source = join(core, 'packages', 'contracts', 'src', 'index.ts');
const target = join(pkg, 'src', 'index.ts');

let upstream;
try {
  upstream = readFileSync(source, 'utf8');
} catch {
  console.error(`No ABI file at ${source}. Pass the path to a moor-core checkout.`);
  process.exit(1);
}

const current = readFileSync(target, 'utf8');
if (check) {
  if (current !== upstream) {
    console.error('src/index.ts differs from moor-core. Run the sync script without --check.');
    process.exit(1);
  }
  console.log('ABIs match moor-core.');
} else if (current === upstream) {
  console.log('ABIs already match moor-core.');
} else {
  writeFileSync(target, upstream);
  console.log(
    'Copied the ABIs from moor-core. Run the web tests: they fail if the app calls something the ABIs lost.',
  );
}
