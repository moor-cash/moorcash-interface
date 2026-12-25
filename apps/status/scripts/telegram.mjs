// Makes the status page write to your Telegram when a part of Moor goes down and when it works again.
//   node scripts/telegram.mjs
// It asks for the token of a bot of yours, finds your chat, sends a first message, and keeps both as secrets of the
// Worker. The token is not shown, written to a file or passed on a command line.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const WAIT_MINUTES = 5;

const say = (text) => process.stdout.write(`${text}\n`);

function askHidden(question) {
  process.stdout.write(question);
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: nowhere, terminal: true });
  lines.on('SIGINT', () => process.exit(1));
  return new Promise((resolve) => {
    lines.question('', (answer) => {
      lines.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

const bot = (token) => async (method, body) => {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error('Telegram does not answer. Check the connection and run this again.');
  });
  const { ok, result, description } = await response.json();
  if (!ok) throw new Error(`Telegram refused: ${description}`);
  return result;
};

/** The chat that opened the bot through our own link, so nobody else who finds the bot gets the messages. */
async function chatOf(call, code) {
  const until = Date.now() + WAIT_MINUTES * 60_000;
  let offset = 0;
  while (Date.now() < until) {
    const updates = await call('getUpdates', { offset, timeout: 20, allowed_updates: ['message'] });
    for (const { update_id, message } of updates) {
      offset = update_id + 1;
      if (message?.text === `/start ${code}`) return String(message.chat.id);
    }
  }
  throw new Error(`Nobody pressed Start within ${WAIT_MINUTES} minutes. Run this again.`);
}

function keep(secrets) {
  const { status } = spawnSync('npx --yes wrangler@4.176.2 secret bulk --env=""', {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    input: JSON.stringify(secrets),
    stdio: ['pipe', 'inherit', 'inherit'],
    shell: true,
  });
  if (status !== 0)
    throw new Error('Cloudflare did not take the secrets. The lines above say why.');
}

try {
  say('In Telegram, open @BotFather, send /newbot and pick a name. It answers with a token.');
  const token = await askHidden('Paste the token here (it stays hidden) and press Enter: ');
  if (!/^\d+:[\w-]{30,}$/.test(token)) throw new Error('That is not a bot token.');
  const call = bot(token);
  const { username } = await call('getMe', {});
  const code = randomBytes(12).toString('hex');
  say(`Open this link and press Start: https://t.me/${username}?start=${code}`);
  const chat = await chatOf(call, code);
  await call('sendMessage', {
    chat_id: chat,
    text: 'Moor will write here when something goes down and when it works again.',
  });
  say('Your chat has the first message. Saving both secrets at Cloudflare…');
  keep({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat });
  say('Done.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
