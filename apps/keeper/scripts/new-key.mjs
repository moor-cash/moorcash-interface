// Makes the wallet the keeper pays from. The key goes straight to Cloudflare, is shown nowhere and kept nowhere else: the
// wallet holds only what fees take, and a new one is as easy to make.
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';

import { base58 } from '@scure/base';

const { privateKey } = generateKeyPairSync('ed25519');
const { d, x } = privateKey.export({ format: 'jwk' });
const [secret, address] = [d, x].map((half) => Buffer.from(half, 'base64url'));
const { status } = spawnSync('npx --yes wrangler@4.176.2 secret put KEEPER_KEY', {
  shell: true,
  input: JSON.stringify([...secret, ...address]),
  stdio: ['pipe', 'inherit', 'inherit'],
});
if (status !== 0) process.exit(1);
process.stdout.write(`\nThe keeper's wallet: ${base58.encode(address)}\nSend it 0.05 SOL.\n`);
