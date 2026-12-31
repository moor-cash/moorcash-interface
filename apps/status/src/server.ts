import { alertOwner } from './alert';
import { checkAll } from './check';
import { page, summary } from './page';
import { CHECKED } from './parts';
import { load, save, type Database, type Records } from './store';

export interface Env {
  DB: Database;
  /** Secrets, set by scripts/telegram.mjs. Without both, nobody is written to. */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}
interface Context {
  waitUntil(promise: Promise<unknown>): void;
}
declare const caches: CacheStorage & { default: Cache };

/** The checks run once a minute, so an answer can be shared for half of one. */
const SHARED_SECONDS = 30;

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

/** What each address answers. The state is for the link in the app's footer, so any site may read it. */
const VIEWS = {
  '/': {
    type: 'text/html; charset=utf-8',
    render: page,
    headers: { 'cache-control': `public, max-age=0, must-revalidate, s-maxage=${SHARED_SECONDS}` },
  },
  '/state.json': {
    type: 'application/json',
    render: ({ histories }: Records, now: number) =>
      JSON.stringify({ state: summary(histories, now).tone }),
    headers: {
      'access-control-allow-origin': '*',
      'cache-control': `public, max-age=60, s-maxage=${SHARED_SECONDS}`,
    },
  },
};
const isView = (path: string): path is keyof typeof VIEWS => Object.hasOwn(VIEWS, path);

const refuse = (text: string, status: number) =>
  new Response(text, {
    status,
    headers: {
      ...HEADERS,
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    if (url.protocol === 'http:' && url.hostname === 'status.moor.cash') {
      url.protocol = 'https:';
      return Response.redirect(url.href, 301);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return refuse('Only GET works here.', 405);
    if (!isView(url.pathname)) return refuse('There is no such page.', 404);
    const { type, render, headers } = VIEWS[url.pathname];

    // Without the query, so nobody can get past the shared answer to the database by adding one.
    const key = new Request(url.origin + url.pathname);
    const shared = await caches.default.match(key);
    if (shared) return shared;
    try {
      const response = new Response(render(await load(env.DB), Date.now()), {
        headers: { ...HEADERS, 'content-type': type, ...headers },
      });
      ctx.waitUntil(caches.default.put(key, response.clone()));
      return response;
    } catch {
      return refuse('The status page cannot read its records right now.', 503);
    }
  },

  async scheduled(_event: unknown, env: Env): Promise<void> {
    const at = Date.now();
    await save(env.DB, await checkAll(CHECKED), at);
    const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = env;
    if (token && chat) await alertOwner(env.DB, { token, chat }, at);
  },
};
