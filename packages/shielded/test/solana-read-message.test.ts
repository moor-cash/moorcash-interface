import { describe, expect, it } from 'vitest';

import {
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  fromBase58,
  largeMessage,
  legacyMessage,
  readMessage,
  tableMessage,
  transferSol,
} from '../src/solana';

const PAYER = fromBase58('6Ns1Pq6GotyGd7DGQ1qUD8CPUiHjf7hBWmTgtteZ2vK3');
const KEY = fromBase58('EhXdQKW497x2m4SQyV6vgpDVMpJG2t38TseyxDhYH9oa');
const OTHER = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const params = {
  payer: PAYER,
  instructions: [
    transferSol(PAYER, KEY, 5n),
    {
      program: TOKEN_PROGRAM,
      accounts: [
        { address: KEY, signer: true },
        { address: OTHER, writable: true },
        { address: SYSTEM_PROGRAM },
      ],
      data: new Uint8Array(300).fill(4),
    },
  ],
  blockhash: new Uint8Array(32).fill(9),
  limits: { units: 200_000, priorityFee: 5_000n, loadedBytes: 70_000 },
};

describe('a transaction somebody else wrote', () => {
  it.each([
    ['small', legacyMessage],
    ['large', largeMessage],
  ])('is read back as it was written, in the %s format', (_, write) => {
    const read = readMessage(write(params));
    expect(read.signers).toEqual([PAYER, KEY]);
    expect(read.blockhash).toEqual(params.blockhash);
    expect(read.limits).toEqual(params.limits);
    const named = read.instructions.map(({ program, accounts, data }) => ({
      ...{ program, data },
      accounts: accounts.map((a) => a.address),
    }));
    expect(named).toEqual(
      params.instructions.map(({ program, accounts, data }) => ({
        ...{ program, data },
        accounts: accounts.map((a) => a.address),
      })),
    );
    // What the network lets a program do with an account is the same in every instruction that names it.
    expect(read.instructions[0]!.accounts).toEqual([
      { address: PAYER, signer: true, writable: true },
      { address: KEY, signer: true, writable: true },
    ]);
    expect(read.instructions[1]!.accounts[2]).toMatchObject({ signer: false, writable: false });
  });

  it('is not read when it takes addresses from a table, or is cut short or too long', () => {
    const table = { address: OTHER, addresses: [OTHER] };
    expect(() => readMessage(tableMessage({ ...params, table }))).toThrow('table');
    for (const write of [legacyMessage, largeMessage]) {
      const message = write(params);
      for (const length of [0, 1, 40, 150, message.length - 1]) {
        expect(() => readMessage(message.slice(0, length))).toThrow();
      }
      expect(() => readMessage(Uint8Array.of(...message, 0))).toThrow('end');
    }
  });

  it('is not read when an instruction names an account that is not there', () => {
    const message = largeMessage(params);
    message[message.length - 303] = 60;
    expect(() => readMessage(message)).toThrow('account');
  });
});
