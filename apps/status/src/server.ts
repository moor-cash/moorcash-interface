import { checkAll } from './check';
import { page } from './page';
import { PARTS } from './parts';
import { load, save, type Database } from './store';

export interface Env {
  DB: Database;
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
    if (url.pathname !== '/') return refuse('There is no such page.', 404);

    // Without the query, so nobody can get past the shared answer to the database by adding one.
    const key = new Request(`${url.origin}/`);
    const shared = await caches.default.match(key);
    if (shared) return shared;
    try {
      const response = new Response(page(await load(env.DB), Date.now()), {
        headers: {
          ...HEADERS,
          'content-type': 'text/html; charset=utf-8',
          'cache-control': `public, max-age=0, must-revalidate, s-maxage=${SHARED_SECONDS}`,
        },
      });
      ctx.waitUntil(caches.default.put(key, response.clone()));
      return response;
    } catch {
      return refuse('The status page cannot read its records right now.', 503);
    }
  },

  async scheduled(_event: unknown, env: Env): Promise<void> {
    const at = Date.now();
    await save(env.DB, await checkAll(PARTS), at);
  },
};
