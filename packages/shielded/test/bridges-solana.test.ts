import { pad } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { BridgeRefusal, bridgeInstructions, readOffer } from '../src/bridges';
import type { BridgeAsk } from '../src/bridges';
import { toHex } from '../src/bytes';
import { SYSTEM_PROGRAM, accountKeys, fromBase58, messageOf } from '../src/solana';
import type { Instruction } from '../src/solana';
import { changed, inside, recorded, text } from './recorded-bridges';

const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const PAYER = fromBase58('6Ns1Pq6GotyGd7DGQ1qUD8CPUiHjf7hBWmTgtteZ2vK3');
const BASE_USDC = pad('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
const ask = (sender: string, receiver: string): BridgeAsk => ({
  fromChain: 101,
  toChain: 8453,
  give: USDC,
  take: BASE_USDC,
  takeDecimals: 6,
  amount: 100_000_000n,
  sender: fromBase58(sender),
  receiver: pad(receiver.toLowerCase() as Hex),
  arrival: pad(receiver.toLowerCase() as Hex),
});
const options = { payer: PAYER, rent: (bytes: number) => BigInt(bytes + 128) * 6960n };
const keysOf = (instruction: Instruction) => instruction.accounts.map((a) => a.address);

describe('an order out of Solana, signed by a one-time key while somebody else pays', () => {
  it("is Relay's own deposit", () => {
    const { sender, answer } = recorded('relay-solana-base');
    const theirs = inside(answer, 'steps.0.items.0.data.instructions.0') as {
      programId: string;
      keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
      data: string;
    };
    const receiver = text(answer, 'protocol.v2.orderData.output.payments.0.recipient');
    const [deposit, ...more] = bridgeInstructions('relay', ask(sender, receiver), answer, options);
    expect(more).toEqual([]);
    expect(deposit!.program).toBe(fromBase58(theirs.programId));
    expect(
      deposit!.accounts.map((a) => [a.address, a.signer ?? false, a.writable ?? false]),
    ).toEqual(theirs.keys.map((k) => [fromBase58(k.pubkey), k.isSigner, k.isWritable]));
    expect(toHex(deposit!.data)).toBe(`0x${theirs.data}`);
  });

  describe('with deBridge', () => {
    const { sender, receiver, answer } = recorded('debridge-solana-base');
    const of = ask(sender, receiver);
    const build = (given: unknown = answer) =>
      bridgeInstructions('debridge', of, given, {
        ...options,
        nonce: BigInt(text(answer, 'order.salt')),
      });

    it('has every account where the bridge puts it, the order among them', () => {
      const [lend, order] = build();
      const transaction = Uint8Array.from(Buffer.from(text(answer, 'tx.data').slice(2), 'hex'));
      const keys = accountKeys(transaction);
      expect(new Set(keysOf(order!))).toEqual(
        new Set(keys.filter((key) => ![6, 7].includes(keys.indexOf(key)))),
      );
      expect(order!.accounts[0]).toMatchObject({ address: of.sender, signer: true });
      // The same call as theirs, but for the note of their own at its end.
      const theirs = toHex(messageOf(transaction)).slice(2);
      const ours = toHex(order!.data).slice(2, -8);
      expect(theirs).toContain(ours);
      expect(lend!.program).toBe(SYSTEM_PROGRAM);
      expect(keysOf(lend!)).toEqual([PAYER, of.sender]);
    });

    it('lends the key the fixed part and its deposits, and not a lamport more', () => {
      const lamports = new DataView(build()[0]!.data.buffer).getBigUint64(4, true);
      // The order's state, its wallet and the count of the key's orders, as a dry run on the live chain opened them.
      const deposits = [176, 165, 16].map(options.rent).reduce((a, b) => a + b);
      expect(lamports).toBe(15_000_000n + deposits);
    });

    it('reads the offer', () => {
      expect(readOffer('debridge', of, answer)).toMatchObject({
        arrives: BigInt(text(answer, 'estimation.dstChainTokenOut.recommendedAmount')),
        fixed: 15_000_000n,
      });
    });

    it('is refused when the solver cannot be read', () => {
      expect(() => build(changed(answer, 'tx.data', '0x1234'))).toThrow(BridgeRefusal);
      expect(() => build(changed(answer, 'tx', {}))).toThrow(BridgeRefusal);
    });
  });

  it('with Mayan moves exactly the amount out of the key and has the payer pay for the rest', () => {
    const { sender, receiver, answer } = recorded('mayan-solana-base');
    const of = ask(sender, receiver);
    const all = bridgeInstructions('mayan', of, answer, options);
    const [vault, loan, move, order] = all;
    expect(keysOf(vault!)[0]).toBe(PAYER);
    expect(keysOf(loan!)).toEqual([PAYER, of.sender]);
    expect(new DataView(loan!.data.buffer, loan!.data.byteOffset).getBigUint64(4, true)).toBe(
      options.rent(10),
    );
    // No program but Solana's own gets the payer's signature.
    expect(all.filter((i) => keysOf(i).includes(PAYER))).toEqual([vault, loan]);
    expect(new DataView(move!.data.buffer, move!.data.byteOffset).getBigUint64(1, true)).toBe(
      of.amount,
    );
    expect(move!.accounts.filter((a) => a.signer).map((a) => a.address)).toEqual([of.sender]);
    expect(order!.accounts.filter((a) => a.signer).map((a) => a.address)).toEqual([of.sender]);
    const data = toHex(order!.data);
    expect(data).toContain(of.receiver.slice(2));
    expect(data).toContain(of.take.slice(2));
  });

  it('is never made for a bridge or a coin it cannot carry', () => {
    const { sender, receiver, answer } = recorded('mayan-solana-base');
    const of = ask(sender, receiver);
    expect(() => bridgeInstructions('lifi', of, answer, options)).toThrow(BridgeRefusal);
    expect(() =>
      bridgeInstructions('mayan', { ...of, give: SYSTEM_PROGRAM }, answer, options),
    ).toThrow(BridgeRefusal);
  });
});
