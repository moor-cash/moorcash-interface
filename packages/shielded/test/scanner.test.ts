import { describe, expect, it, vi } from 'vitest';

import {
  BLS12_381_R,
  IncrementalMerkleTree,
  domainValue,
  noteCommitment,
  outputRho,
} from '@moor/circuits';

import {
  MemoryStore,
  ScanIntegrityError,
  DEFAULT_CONFIRMATIONS,
  Scanner,
  deriveShieldedKeys,
  encryptNote,
  evmChain,
  newPaymentAddress,
  noteFinder,
} from '../src/index';
import type { PaymentAddress, PoolEvent, PoolEventSource } from '../src/index';

const chain = evmChain(31337n);
const domain = domainValue(1, 31337n, new Uint8Array(32).fill(5));
const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
const USDC = 77n;
const ETH = 88n;

const randomField = () =>
  BigInt(`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}`) %
  BLS12_381_R;

/**
 * A synthetic chain: each transaction logs three nullifiers then five commitments, as Pool.transact does; outputs a
 * test leaves out are zero-value notes to Bob.
 */
class FakePool implements PoolEventSource {
  log: PoolEvent[] = [];
  tree = new IncrementalMerkleTree();
  private roots = new Set<bigint>([this.tree.root]);
  block = 100n;

  transact(
    outputs: [PaymentAddress, bigint, bigint][],
    nullifiers = [randomField(), randomField(), randomField()],
  ) {
    this.block += 1n;
    let logIndex = 0;
    for (const nullifier of nullifiers) {
      this.log.push({
        type: 'nullifier',
        blockNumber: this.block,
        logIndex: logIndex++,
        nullifier,
      });
    }
    const padded = [...outputs];
    while (padded.length < 5) padded.push([newPaymentAddress(bob), 0n, ETH]);
    padded.forEach(([to, value, assetId], j) => {
      const note = {
        value,
        assetId,
        owner: to.ownerD,
        rho: outputRho(nullifiers as [bigint, bigint, bigint], j),
        rseed: crypto.getRandomValues(new Uint8Array(32)),
        label: 0x1abe1n,
      };
      const commitment = noteCommitment(domain, note);
      const leafIndex = this.tree.insert(commitment);
      this.roots.add(this.tree.root);
      this.log.push({
        type: 'commitment',
        blockNumber: this.block,
        logIndex: logIndex++,
        leafIndex,
        commitment,
        ciphertext: encryptNote({ note, recipient: to, domain, ovk: bob.ovk }),
      });
    });
  }

  /** Takes back every transaction from `block` on, as a chain does that replaces those blocks. Returns their logs. */
  undo(block: bigint) {
    const undone = this.log.filter((e) => e.blockNumber >= block);
    const kept = this.log.filter((e) => e.blockNumber < block);
    this.log = [];
    this.tree = new IncrementalMerkleTree();
    this.roots = new Set([this.tree.root]);
    this.replay(kept);
    return undone;
  }

  /** Puts logs of whole transactions on the chain, in `block` when given. */
  replay(events: PoolEvent[], block?: bigint) {
    for (const event of events) {
      this.log.push({ ...event, blockNumber: block ?? event.blockNumber });
      if (event.type !== 'commitment') continue;
      this.tree.insert(event.commitment);
      this.roots.add(this.tree.root);
    }
  }

  leavesAt(block: bigint) {
    return this.log.filter((e) => e.type === 'commitment' && e.blockNumber <= block).length;
  }

  /** A transaction between other people, too many of which would take long to encrypt. */
  transactElsewhere() {
    this.block += 1n;
    const at = { blockNumber: this.block };
    const commitments = Array.from({ length: 5 }, randomField);
    const first = this.tree.insertMany(commitments);
    this.roots.add(this.tree.root);
    for (let i = 0; i < 3; i++) {
      this.log.push({ type: 'nullifier', ...at, logIndex: i, nullifier: randomField() });
    }
    commitments.forEach((commitment, i) => {
      const ciphertext = new Uint8Array();
      const leafIndex = first + i;
      this.log.push({
        type: 'commitment',
        ...at,
        logIndex: 3 + i,
        leafIndex,
        commitment,
        ciphertext,
      });
    });
  }

  latestBlock() {
    return Promise.resolve(this.block);
  }

  events(from: bigint, to: bigint) {
    // Reversed on purpose: the scanner must order events itself.
    return Promise.resolve(
      this.log.filter((e) => e.blockNumber >= from && e.blockNumber <= to).reverse(),
    );
  }

  isKnownRoot(root: bigint) {
    return Promise.resolve(this.roots.has(root));
  }
}

const toAlice = () => newPaymentAddress(alice);
const toBob = () => newPaymentAddress(bob);

describe('scanner', () => {
  it('mirrors the tree, finds the account notes, skips zero-value outputs and others notes', async () => {
    const pool = new FakePool();
    pool.transact([
      [toAlice(), 5_000n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    pool.transact([
      [toBob(), 9n, USDC],
      [toAlice(), 2n * 10n ** 18n, ETH],
      [toBob(), 0n, ETH],
    ]);
    pool.transact([
      [toBob(), 1n, USDC],
      [toBob(), 1n, USDC],
      [toBob(), 0n, ETH],
    ]);

    const store = new MemoryStore();
    const scanner = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store,
      startBlock: 100n,
      pageSize: 1n,
    });
    const result = await scanner.sync();
    expect(result.found).toHaveLength(2);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(scanner.tree.size).toBe(15);
    expect(scanner.balances()).toEqual(
      new Map([
        [USDC, 5_000n],
        [ETH, 2n * 10n ** 18n],
      ]),
    );
    expect(scanner.notes().map((n) => n.position)).toEqual([0, 6]);

    const bobScanner = await Scanner.open({
      confirmations: 0n,
      keys: bob,
      domain,
      source: pool,
      store: new MemoryStore(),
    });
    await bobScanner.sync();
    expect(bobScanner.balance(USDC)).toBe(11n);
  });

  it('saves nothing of an answer that leaves out the last transaction, and reads it again', async () => {
    const pool = new FakePool();
    pool.transact([[toAlice(), 5n, USDC]]);
    pool.transact([[toAlice(), 7n, USDC]]);
    const whole = pool.tree.size;
    let short = true;
    const store = new MemoryStore();
    const scanner = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: {
        latestBlock: () => pool.latestBlock(),
        isKnownRoot: (root) => pool.isKnownRoot(root),
        leafCount: () => Promise.resolve(whole),
        events: (from, to) => pool.events(from, short ? to - 1n : to),
      },
      store,
      startBlock: 100n,
    });
    await expect(scanner.sync()).rejects.toThrow('the pool had 10 leaves');
    short = false;
    await scanner.sync();
    expect(scanner.balance(USDC)).toBe(12n);
    expect(scanner.tree.root).toBe(pool.tree.root);
  });

  it('runs syncs asked for at the same time one after another', async () => {
    const pool = new FakePool();
    pool.transact([[toAlice(), 5n, USDC]]);
    const scanner = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: new MemoryStore(),
      startBlock: 100n,
    });
    const [first, second] = await Promise.all([scanner.sync(), scanner.sync()]);
    expect(first.found).toHaveLength(1);
    expect(second.found).toHaveLength(0);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(scanner.next).toBe(pool.block + 1n);
    expect(scanner.balance(USDC)).toBe(5n);
  });

  it('marks a note spent when its nullifier appears, and keeps that across a reopen', async () => {
    const pool = new FakePool();
    pool.transact([
      [toAlice(), 700n, USDC],
      [toAlice(), 300n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    const store = new MemoryStore();
    const scanner = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store,
    });
    await scanner.sync();
    const [first] = scanner.notes();

    pool.transact(
      [
        [toBob(), 700n, USDC],
        [toAlice(), 0n, USDC],
        [toAlice(), 0n, ETH],
      ],
      [first!.nullifier, randomField(), randomField()],
    );
    const result = await scanner.sync();
    expect(result.spent.map((n) => n.position)).toEqual([0]);
    expect(scanner.balance(USDC)).toBe(300n);
    expect(scanner.notes({ includeSpent: true })).toHaveLength(2);

    const reopened = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store,
    });
    expect(reopened.tree.root).toBe(pool.tree.root);
    expect(reopened.balance(USDC)).toBe(300n);
    const nothingNew = await reopened.sync();
    expect(nothingNew.found).toHaveLength(0);
  });

  it('finds a note created and spent inside the same page', async () => {
    const pool = new FakePool();
    pool.transact([
      [toAlice(), 50n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    const probe = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: new MemoryStore(),
    });
    await probe.sync();
    pool.transact(
      [
        [toBob(), 50n, USDC],
        [toBob(), 0n, USDC],
        [toBob(), 0n, ETH],
      ],
      [probe.notes()[0]!.nullifier, randomField(), randomField()],
    );

    const scanner = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: new MemoryStore(),
      pageSize: 1_000n,
    });
    await scanner.sync();
    expect(scanner.balance(USDC)).toBe(0n);
    expect(scanner.notes({ includeSpent: true })[0]?.spent).toBe(true);
  });

  it('stops on a missing leaf, a commitment without its nullifiers, or a root the pool never had', async () => {
    const pool = new FakePool();
    pool.transact([
      [toAlice(), 1n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    pool.transact([
      [toAlice(), 1n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);

    const gap = {
      latestBlock: () => pool.latestBlock(),
      events: async (a: bigint, b: bigint) =>
        (await pool.events(a, b)).filter((e) => !(e.type === 'commitment' && e.leafIndex === 1)),
    };
    await expect(
      (
        await Scanner.open({
          confirmations: 0n,
          keys: alice,
          domain,
          source: gap,
          store: new MemoryStore(),
        })
      ).sync(),
    ).rejects.toThrow(ScanIntegrityError);

    const noNullifiers = {
      latestBlock: () => pool.latestBlock(),
      events: async (a: bigint, b: bigint) =>
        (await pool.events(a, b)).filter((e) => e.type === 'commitment'),
    };
    await expect(
      (
        await Scanner.open({
          confirmations: 0n,
          keys: alice,
          domain,
          source: noNullifiers,
          store: new MemoryStore(),
        })
      ).sync(),
    ).rejects.toThrow(/three nullifiers/);

    const foreignRoot = {
      latestBlock: () => pool.latestBlock(),
      events: (a: bigint, b: bigint) => pool.events(a, b),
      isKnownRoot: () => Promise.resolve(false),
    };
    await expect(
      (
        await Scanner.open({
          confirmations: 0n,
          keys: alice,
          domain,
          source: foreignRoot,
          store: new MemoryStore(),
        })
      ).sync(),
    ).rejects.toThrow(/root/);
  });

  it('does not save a page whose root the pool never had, so the next scan recovers', async () => {
    const pool = new FakePool();
    pool.transact([
      [toAlice(), 7n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    pool.transact([
      [toAlice(), 3n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    const store = new MemoryStore();
    const options = { keys: alice, domain, store, startBlock: 100n, pageSize: 1n };

    // Honest for the first page with leaves, wrong once on the second, as a lagging RPC node would be.
    let checks = 0;
    const flaky: PoolEventSource = {
      latestBlock: () => pool.latestBlock(),
      events: (a, b) => pool.events(a, b),
      isKnownRoot: (root) => (++checks === 2 ? Promise.resolve(false) : pool.isKnownRoot(root)),
    };
    const first = await Scanner.open({ confirmations: 0n, ...options, source: flaky });
    await expect(first.sync()).rejects.toThrow(ScanIntegrityError);

    const saved = await store.load();
    expect(saved?.nextBlock).toBe(102n);
    expect(saved?.tree.map(({ leaves }) => leaves.length)).toEqual([5 * 32]);

    // Nothing of the refused page stays behind, in the tree or in the balance.
    expect(first.balance(USDC)).toBe(7n);
    expect(first.next).toBe(102n);
    const { found } = await first.sync();
    expect(found.map((n) => n.note.value)).toEqual(expect.arrayContaining([3n]));
    expect(first.tree.root).toBe(pool.tree.root);
    expect(first.balance(USDC)).toBe(10n);
    expect((await store.load())?.nextBlock).toBe(103n);
  });

  describe('with a source that counts the leaves at a block', () => {
    /** A pool on a long chain, with every request the scan makes of it. */
    function counted({ keepsState = true } = {}) {
      const pool = new FakePool();
      const asked = { counts: 0, logs: [] as [bigint, bigint][] };
      const source: PoolEventSource = {
        latestBlock: () => pool.latestBlock(),
        isKnownRoot: (root) => pool.isKnownRoot(root),
        events: (from, to) => {
          asked.logs.push([from, to]);
          return pool.events(from, to);
        },
        leafCount: (block) => {
          asked.counts++;
          if (!keepsState && block < pool.block) return Promise.reject(new Error('missing trie'));
          return Promise.resolve(
            pool.log.filter((e) => e.type === 'commitment' && e.blockNumber <= block).length,
          );
        },
      };
      const store = new MemoryStore();
      const open = () =>
        Scanner.open({
          confirmations: 0n,
          keys: alice,
          domain,
          source,
          store,
          startBlock: 100n,
          pageSize: 100n,
        });
      return { pool, asked, store, open };
    }

    it('reads no logs of a pool nobody has paid into, and remembers how far that holds', async () => {
      const { pool, asked, store, open } = counted();
      pool.block = 1_000_000n;
      const scanner = await open();
      await scanner.sync();
      expect(scanner.next).toBe(1_000_001n);
      expect(await scanner.incoming()).toEqual([]);
      expect((await store.load())?.nextBlock).toBe(1_000_001n);

      pool.transact([[toAlice(), 5n, USDC]]);
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);
      expect(asked.logs).toEqual([[1_000_001n, 1_000_001n]]);
    });

    it('starts reading next to the first payment', async () => {
      const { pool, asked, open } = counted();
      pool.block = 700_000n;
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.block = 700_150n;
      pool.transact([[toAlice(), 6n, USDC]]);
      pool.block = 700_400n;
      const scanner = await open();
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(11n);
      expect(scanner.tree.root).toBe(pool.tree.root);
      expect(asked.logs[0]![0]).toBeGreaterThan(699_900n);
      expect(asked.logs.length).toBeLessThan(7);
    });

    it('reads from the start when the node has dropped the old state', async () => {
      const { pool, asked, open } = counted({ keepsState: false });
      pool.block = 250n;
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.block = 350n;
      const scanner = await open();
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);
      expect(asked.logs[0]).toEqual([100n, 199n]);
    });

    it('reads every block after the first payment, since a payout adds no leaf', async () => {
      const { pool, asked, open } = counted();
      pool.transact([[toAlice(), 5n, USDC]]);
      const scanner = await open();
      await scanner.sync();
      asked.logs.length = 0;
      pool.block += 250n;
      await scanner.sync();
      expect(asked.logs).toEqual([
        [102n, 201n],
        [202n, 301n],
        [302n, 351n],
      ]);
    });
  });

  describe('over many pages', () => {
    /** Ten payments of 1 to 512, one every hundred blocks, read a hundred blocks at a time. */
    async function paid(answer: (page: number) => Promise<void>) {
      const pool = new FakePool();
      for (let i = 0; i < 10; i++) {
        pool.block = 100n * BigInt(i + 1) + 50n;
        pool.transact([[toAlice(), 1n << BigInt(i), USDC]]);
      }
      const state = { underWay: 0, most: 0 };
      const source: PoolEventSource = {
        latestBlock: () => pool.latestBlock(),
        isKnownRoot: (root) => pool.isKnownRoot(root),
        events: async (from, to) => {
          state.most = Math.max(state.most, ++state.underWay);
          await answer(Number(from / 100n)).finally(() => state.underWay--);
          return pool.events(from, to);
        },
        pageSize: 100n,
      };
      const store = new MemoryStore();
      const options = { keys: alice, domain, source, store, startBlock: 100n, confirmations: 0n };
      return { pool, state, store, scanner: await Scanner.open(options) };
    }

    it('asks for some at the same time and takes them in in order, whichever comes first', async () => {
      const { pool, state, scanner } = await paid(
        (page) => new Promise((answer) => setTimeout(answer, page % 4 === 1 ? 20 : 1)),
      );
      const { found } = await scanner.sync();
      expect(found.map((n) => n.note.value)).toEqual([
        1n,
        2n,
        4n,
        8n,
        16n,
        32n,
        64n,
        128n,
        256n,
        512n,
      ]);
      expect(scanner.tree.root).toBe(pool.tree.root);
      expect(state.most).toBe(4);
    });

    it('keeps the pages before one that fails, and goes on from there', async () => {
      let down = true;
      const { pool, store, scanner } = await paid((page) =>
        down && page === 6 ? Promise.reject(new Error('no answer')) : Promise.resolve(),
      );
      await expect(scanner.sync()).rejects.toThrow('no answer');
      expect(scanner.balance(USDC)).toBe(31n);
      expect((await store.load())?.nextBlock).toBe(600n);
      down = false;
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(1_023n);
      expect(scanner.tree.root).toBe(pool.tree.root);
    });
  });

  it('takes in a crowded page in parts, each ending on a whole block', async () => {
    const pool = new FakePool();
    pool.transact([[toAlice(), 5n, USDC]]);
    for (let i = 0; i < 260; i++) {
      pool.transactElsewhere();
      // Two transactions in a block now and then, also where a part would end.
      if (i % 3 === 0) {
        pool.block -= 1n;
        const moved = pool.log.splice(-8).map((e) => ({ ...e, logIndex: e.logIndex + 8 }));
        pool.log.push(...moved.map((e) => ({ ...e, blockNumber: pool.block })));
      }
    }
    pool.transact([[toAlice(), 7n, USDC]]);
    const store = new MemoryStore();
    const apply = vi.spyOn(store, 'apply');
    const options = { keys: alice, domain, source: pool, store, startBlock: 100n };
    const scanner = await Scanner.open({ ...options, confirmations: 0n });
    await scanner.sync();
    expect(scanner.balance(USDC)).toBe(12n);
    expect(scanner.tree.root).toBe(pool.tree.root);
    expect(apply).toHaveBeenCalledTimes(3);
    for (const [{ nextBlock, leaves }] of apply.mock.calls) {
      expect(leaves.length % (5 * 32)).toBe(0);
      expect(nextBlock).toBeLessThanOrEqual(pool.block + 1n);
    }
    const again = await Scanner.open({ ...options, confirmations: 0n });
    expect(again.tree.root).toBe(pool.tree.root);
    expect(again.balance(USDC)).toBe(12n);
  });

  describe('with a crowded page', () => {
    /** A payment of 5 and 260 transactions of others, more than one part takes. */
    function crowded(isKnownRoot: (pool: FakePool, root: bigint) => boolean) {
      const pool = new FakePool();
      pool.transact([[toAlice(), 5n, USDC]]);
      for (let i = 0; i < 260; i++) pool.transactElsewhere();
      const roots: bigint[] = [];
      const source: PoolEventSource = {
        latestBlock: () => pool.latestBlock(),
        events: (from, to) => pool.events(from, to),
        isKnownRoot: (root) => {
          roots.push(root);
          return Promise.resolve(isKnownRoot(pool, root));
        },
      };
      const store = new MemoryStore();
      const apply = vi.spyOn(store, 'apply');
      const options = { keys: alice, domain, source, startBlock: 100n, confirmations: 0n };
      const open = (from = store) => Scanner.open({ ...options, store: from });
      return { pool, roots, store, apply, open };
    }

    it('asks the pool about its last root only, which all the others lead to', async () => {
      const { pool, roots, store, apply, open } = crowded(() => true);
      const first = await open();
      await first.sync();
      expect(apply).toHaveBeenCalledTimes(3);
      expect(roots).toEqual([pool.tree.root]);

      // A later part spends what an earlier one paid, and the earlier one is saved as it was.
      const [note] = first.notes();
      for (let i = 0; i < 130; i++) pool.transactElsewhere();
      pool.transact([[toAlice(), 7n, USDC]]);
      for (let i = 0; i < 130; i++) pool.transactElsewhere();
      pool.transact([[toAlice(), 3n, USDC]], [note!.nullifier, randomField(), randomField()]);
      await first.sync();
      const fresh = new MemoryStore();
      await (await open(fresh)).sync();
      for (const saved of [store, fresh]) {
        const again = await open(saved);
        expect(again.balance(USDC)).toBe(10n);
        expect(again.tree.root).toBe(pool.tree.root);
        expect((await saved.load())?.nextBlock).toBe(pool.block + 1n);
      }
    });

    it('saves no part of it when the pool never had that root', async () => {
      const { apply, open } = crowded((pool, root) => root !== pool.tree.root);
      const scanner = await open();
      await expect(scanner.sync()).rejects.toThrow('not a root the pool has had');
      expect(apply).not.toHaveBeenCalled();
    });
  });

  it('opens only what its note finder points out', async () => {
    const pool = new FakePool();
    pool.transact([[toAlice(), 5n, USDC]]);
    // One that overlooks everything: it takes the account for one with other keys.
    const asked = vi.fn(noteFinder(deriveShieldedKeys(new Uint8Array(64).fill(9), alice.chain)));
    const options = { keys: alice, domain, source: pool, startBlock: 100n, confirmations: 0n };
    const blind = await Scanner.open({ ...options, store: new MemoryStore(), findNotes: asked });
    await blind.sync();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(blind.balance(USDC)).toBe(0n);
    expect(blind.tree.root).toBe(pool.tree.root);
  });

  it('defaults to DEFAULT_CONFIRMATIONS behind the head', () => {
    expect(DEFAULT_CONFIRMATIONS).toBe(10n);
  });

  it('stays the given number of confirmations behind the head', async () => {
    const pool = new FakePool();
    for (const value of [1n, 2n, 4n]) {
      pool.transact([
        [toAlice(), value, USDC],
        [toAlice(), 0n, USDC],
        [toAlice(), 0n, ETH],
      ]);
    }
    const scanner = await Scanner.open({
      keys: alice,
      domain,
      source: pool,
      store: new MemoryStore(),
      startBlock: 100n,
      confirmations: 2n,
    });
    const result = await scanner.sync();
    expect(result.toBlock).toBe(101n);
    expect(scanner.balance(USDC)).toBe(1n);

    const idle = await scanner.sync();
    expect(idle.toBlock).toBe(101n);
    expect(idle.found).toHaveLength(0);

    pool.transact([
      [toAlice(), 8n, USDC],
      [toAlice(), 0n, USDC],
      [toAlice(), 0n, ETH],
    ]);
    await scanner.sync();
    expect(scanner.balance(USDC)).toBe(3n);
  });

  describe('with blocks too new to save', () => {
    /** Reads up to the head and saves what is ten blocks old. */
    function young() {
      const pool = new FakePool();
      const store = new MemoryStore();
      const asked: [bigint, bigint][] = [];
      const source = {
        latestBlock: () => pool.latestBlock(),
        isKnownRoot: (root: bigint) => pool.isKnownRoot(root),
        leafCount: (block: bigint) => Promise.resolve(pool.leavesAt(block)),
        events: (from: bigint, to: bigint) => {
          asked.push([from, to]);
          return pool.events(from, to);
        },
      };
      const open = () =>
        Scanner.open({
          keys: alice,
          domain,
          source,
          store,
          startBlock: 100n,
          pageSize: 1_000n,
          confirmations: 0n,
          settledAfter: 10n,
        });
      return { pool, store, source, asked, open };
    }
    const saved = async (store: MemoryStore) => {
      const state = await store.load();
      const leaves = state?.tree.reduce((sum, part) => sum + part.leaves.length / 32, 0);
      return { next: state?.nextBlock, notes: state?.notes ?? [], leaves };
    };

    it('counts a payment at once and saves it only when it is old enough', async () => {
      const { pool, store, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      expect((await scanner.sync()).found).toHaveLength(1);
      expect(scanner.balance(USDC)).toBe(5n);
      expect((await saved(store)).notes).toHaveLength(0);

      pool.block += 9n;
      expect((await scanner.sync()).found).toHaveLength(0);
      expect((await saved(store)).notes).toHaveLength(0);

      pool.block += 1n;
      await scanner.sync();
      expect(await saved(store)).toMatchObject({
        next: 102n,
        notes: [{ spent: false }],
        leaves: 5,
      });
      expect(scanner.tree.root).toBe(pool.tree.root);
      expect((await open()).balance(USDC)).toBe(5n);
    });

    it('reads blocks again that the node called empty although they were not', async () => {
      for (const after of [3_000n, 9_000n]) {
        const { pool, store, source, asked, open } = young();
        const scanner = await open();
        pool.transact([[toAlice(), 5n, USDC]]);
        pool.block += 20n;
        await scanner.sync();
        pool.transact([[toAlice(), 7n, USDC]]);
        const paidAt = pool.block;
        pool.block += after;

        const { events } = source;
        let silent = true;
        source.events = async (from, to) => {
          const told = await events(from, to);
          if (!silent || from > paidAt || to < paidAt) return told;
          silent = false;
          return [];
        };
        asked.length = 0;
        expect((await scanner.sync()).found).toHaveLength(1);
        expect(asked.filter(([from, to]) => from <= paidAt && to >= paidAt)).toHaveLength(2);
        expect(scanner.balance(USDC)).toBe(12n);
        const { next, leaves } = await saved(store);
        expect(leaves).toBe(10);
        expect(next).toBeGreaterThan(paidAt);
        expect((await open()).balance(USDC)).toBe(12n);
      }
    });

    it('drops a payment the chain undid', async () => {
      const { pool, store, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.transact([[toAlice(), 7n, USDC]]);
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(12n);

      const before = scanner.changes;
      pool.undo(102n);
      pool.block += 1n;
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);
      expect(scanner.changes).toBeGreaterThan(before);
      expect(scanner.tree.root).toBe(pool.tree.root);

      pool.block += 20n;
      await scanner.sync();
      expect((await saved(store)).notes).toHaveLength(1);
    });

    it('finds a payment that landed again in a block it had read as empty', async () => {
      const { pool, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.transact([[toAlice(), 7n, USDC]]);
      const undone = pool.undo(102n);
      pool.block = 105n;
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);

      pool.replay(undone, 104n);
      pool.block = 106n;
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(12n);
      expect(scanner.notes().map((n) => n.blockNumber)).toEqual([101n, 104n]);
    });

    it('sees the same number of leaves with others in their place', async () => {
      const { pool, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      await scanner.sync();

      pool.undo(101n);
      pool.block = 100n;
      pool.transact([[toAlice(), 9n, USDC]]);
      pool.block += 1n;
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(9n);
    });

    it('unspends a note when the payment that spent it was undone', async () => {
      const { pool, store, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.block += 5n;
      await scanner.sync();
      const [note] = scanner.notes();
      pool.transact([], [note!.nullifier, randomField(), randomField()]);
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(0n);

      // The note is old enough to save, the payment is not: it must not be saved as spent.
      pool.block += 9n;
      await scanner.sync();
      expect((await saved(store)).notes).toMatchObject([{ spent: false }]);

      pool.undo(107n);
      pool.block += 1n;
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);
    });

    it('saves the old part of a long scan at once', async () => {
      const { pool, store, asked, open } = young();
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.block = 150n;
      pool.transact([[toAlice(), 7n, USDC]]);
      const scanner = await open();
      await scanner.sync();
      expect(asked).toEqual([
        [100n, 141n],
        [142n, 151n],
      ]);
      expect(scanner.balance(USDC)).toBe(12n);
      expect(await saved(store)).toMatchObject({ next: 142n, leaves: 5 });
    });

    it('takes a node that leaves out the newest logs for one that has not caught up', async () => {
      const { pool, source, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      const { events } = source;
      let short = 1;
      source.events = (from, to) => (short-- > 0 ? Promise.resolve([]) : events(from, to));
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);
    });

    it('gives up after a few tries when what it saved is not of this chain', async () => {
      const { pool, store, open } = young();
      const scanner = await open();
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.block += 20n;
      await scanner.sync();
      expect((await saved(store)).leaves).toBe(5);
      pool.undo(101n);
      pool.block += 1n;
      await expect(scanner.sync()).rejects.toThrow(ScanIntegrityError);
    });

    it('reads no logs of a pool nobody has paid into, and saves only what is old enough', async () => {
      const { pool, store, asked, open } = young();
      pool.block = 5_000n;
      const scanner = await open();
      await scanner.sync();
      expect(asked).toHaveLength(0);
      expect((await saved(store)).next).toBe(4_991n);

      // The first payment lands in a block already passed over.
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.replay(pool.undo(5_001n), 4_998n);
      await scanner.sync();
      expect(scanner.balance(USDC)).toBe(5n);
    });
  });

  describe('ahead of the scan', () => {
    const openFor = (keys: typeof alice, pool: FakePool, store = new MemoryStore()) =>
      Scanner.open({
        keys,
        domain,
        source: pool,
        store,
        startBlock: 100n,
        pageSize: 50n,
        confirmations: 2n,
      });

    it('shows a payment before it is settled, without counting it as money', async () => {
      const pool = new FakePool();
      const scanner = await openFor(alice, pool);
      pool.transact([
        [toAlice(), 5n, USDC],
        [toBob(), 7n, USDC],
        [toAlice(), 0n, ETH],
      ]);
      await scanner.sync();
      const [payment, ...others] = await scanner.incoming();
      expect(others).toHaveLength(0);
      expect(payment).toMatchObject({ value: 5n, assetId: USDC, blockNumber: 101n });
      expect(scanner.balance(USDC)).toBe(0n);

      pool.block += 2n;
      const { found } = await scanner.sync();
      expect(found[0]).toMatchObject({ position: payment!.position, received: true });
      expect(scanner.balance(USDC)).toBe(5n);
      expect(await scanner.incoming()).toHaveLength(0);
    });

    it('leaves out what the account made itself, such as its change', async () => {
      const pool = new FakePool();
      const scanner = await openFor(bob, pool);
      pool.transact([
        [toBob(), 5n, USDC],
        [toAlice(), 3n, USDC],
      ]);
      await scanner.sync();
      expect(await scanner.incoming()).toHaveLength(0);
    });

    it('takes what an account pays to its own given-out address as a payment', async () => {
      const pool = new FakePool();
      const main = toBob();
      const scanner = await Scanner.open({
        keys: bob,
        domain,
        source: pool,
        store: new MemoryStore(),
        startBlock: 100n,
        pageSize: 50n,
        confirmations: 2n,
        mainDiversifier: main.diversifier,
      });
      pool.transact([
        [main, 5n, USDC],
        [toBob(), 9n, USDC],
      ]);
      await scanner.sync();
      expect(await scanner.incoming()).toMatchObject([{ value: 5n }]);
      pool.block += 2n;
      await scanner.sync();
      expect(scanner.paidToSelf()).toMatchObject([{ note: { value: 5n } }]);
      expect(scanner.sent()).toHaveLength(0);
      expect(scanner.balance(USDC)).toBe(14n);
    });

    it('reads nothing while the scan is more than a page behind', async () => {
      const pool = new FakePool();
      const scanner = await openFor(alice, pool);
      pool.transact([[toAlice(), 5n, USDC]]);
      pool.block += 60n;
      expect(await scanner.incoming()).toHaveLength(0);
    });

    it('saves blocks with nothing in them as often as it is told', async () => {
      const pool = new FakePool();
      const store = new MemoryStore();
      const options = { keys: alice, domain, source: pool, store, startBlock: 100n };
      const scanner = await Scanner.open({
        ...options,
        confirmations: 0n,
        pageSize: 5_000n,
        saveEvery: 50n,
      });
      pool.block += 40n;
      await scanner.sync();
      expect(await store.load()).toBeUndefined();
      pool.block += 20n;
      await scanner.sync();
      expect((await store.load())?.nextBlock).toBe(161n);
    });

    it('saves blocks with nothing in them a page at a time', async () => {
      const pool = new FakePool();
      const store = new MemoryStore();
      const scanner = await openFor(alice, pool, store);
      const apply = vi.spyOn(store, 'apply');
      for (let i = 0; i < 40; i++) {
        pool.block += 1n;
        await scanner.sync();
      }
      expect(scanner.next).toBe(139n);
      expect(apply).not.toHaveBeenCalled();
      pool.block += 20n;
      await scanner.sync();
      expect(apply).toHaveBeenCalledTimes(1);
      expect((await store.load())?.nextBlock).toBe(159n);
    });
  });
});
