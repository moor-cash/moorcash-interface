import { afterEach, describe, expect, it, vi } from 'vitest';

const HERE = '0xCd8b4D4b1784Fbe79fFC458F4a7548ef48f39aa1';
const BASE = '0xc09aee350BD982677A842C0c2D6B22BFc290A17E';
const REGISTRY = '0x00000000000000000000000000000000000000AA';
const REGISTERED = '0x00000000000000000000000000000000000000bb';

/** The router a build with these settings sends through on `chain`. */
async function routerOn(chain: string, env: Record<string, string>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { readRelayRouter } = await import('../src/lib/registry');
  return readRelayRouter(chain);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the relay router of a chain', () => {
  const named = {
    VITE_MOOR_RELAY_ROUTER_ROBINHOOD: HERE,
    VITE_MOOR_RELAY_ROUTER_BASE: BASE,
  };

  it('is the one the build names for it', async () => {
    expect(await routerOn('robinhood', named)).toBe(HERE);
    expect(await routerOn('base', named)).toBe(BASE);
  });

  it('is none where the build names none', async () => {
    expect(await routerOn('ethereum', named)).toBeNull();
    expect(await routerOn('nowhere', named)).toBeNull();
  });

  it('comes from the registry on Robinhood Chain alone once there is one', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        Response.json({
          jsonrpc: '2.0',
          id: 1,
          result: `0x${REGISTERED.slice(2).padStart(64, '0')}`,
        }),
      ),
    );
    const env = { ...named, VITE_MOOR_REGISTRY: REGISTRY };
    expect(await routerOn('robinhood', env)).toBe(REGISTERED);
    expect(await routerOn('base', env)).toBe(BASE);
  });
});
