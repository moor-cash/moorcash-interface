import { CHECKED } from './parts';
import { markTold, untold, type Database, type Incident } from './store';
import { date, lasted, time } from './words';

/** The Telegram bot that writes to the owner, and the chat it writes in. */
export interface Telegram {
  token: string;
  chat: string;
}

const ANSWER_MS = 10_000;

const nameOf = (part: string) => CHECKED.find(({ id }) => id === part)?.name ?? part;

const line = ({ part, started, ended }: Incident) =>
  ended === null
    ? `Down: ${nameOf(part)}, since ${date(started)}, ${time(started)} UTC`
    : `Working again: ${nameOf(part)}, after ${lasted(started, ended)}`;

export const alertText = (incidents: Incident[]) =>
  [...incidents.map(line), '', 'https://status.moor.cash'].join('\n');

async function send({ token, chat }: Telegram, text: string): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, link_preview_options: { is_disabled: true } }),
    signal: AbortSignal.timeout(ANSWER_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Telegram answered ${response.status}`);
}

/** Sends the owner what changed. News that could not be sent stays untold, so the next round of checks tries again. */
export async function alertOwner(db: Database, telegram: Telegram, at: number): Promise<void> {
  const news = await untold(db, at);
  if (news.length === 0) return;
  await send(telegram, alertText(news));
  await markTold(db, news);
}
