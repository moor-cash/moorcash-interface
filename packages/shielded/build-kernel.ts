// Compiles a kernel to WebAssembly and puts it next to the code that loads it: `node build-kernel.ts prover` or
// `node build-kernel.ts scan-kernel`. The result is in git, so that building the app takes no Rust; CI builds it again and
// compares.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const KERNELS: Partial<Record<string, { built: string; to: string }>> = {
  prover: { built: 'moor_prover.wasm', to: 'groth16-kernel.wasm' },
  'scan-kernel': { built: 'moor_scan.wasm', to: 'scan-kernel.wasm' },
};

const [, , name = ''] = process.argv;
const kernel = KERNELS[name];
if (!kernel) throw new Error(`name one of these: ${Object.keys(KERNELS).join(', ')}`);

const here = join(import.meta.dirname, name);
const target = 'wasm32-unknown-unknown';
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
const targetDir = process.env.CARGO_TARGET_DIR ?? join(here, 'target');

execFileSync('cargo', ['build', '--release', '--locked', '--target', target], {
  cwd: here,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    CARGO_ENCODED_RUSTFLAGS: [
      '-Ctarget-feature=+simd128',
      // Error messages name source files. Keep the home folder of whoever builds out of them.
      `--remap-path-prefix=${cargoHome}=cargo`,
      `--remap-path-prefix=${here}=${name}`,
    ].join('\x1f'),
  },
});

const built = join(targetDir, target, 'release', kernel.built);
if (readFileSync(built).includes(homedir())) {
  throw new Error('the build contains a path of this computer');
}
copyFileSync(built, join(import.meta.dirname, 'src', kernel.to));
