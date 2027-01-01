import { bigIntToBytesBE } from '@moor/circuits';
import { sha256 } from '@noble/hashes/sha256';
import { keccak256, zeroHash } from 'viem';

import { concatBytes, fromHex } from '../bytes';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  fromBase58,
  keyBytes,
  programAddress,
  tokenAccountOf,
} from '../solana/address';
import type { SolanaAddress } from '../solana/address';
import { u16, u64, u8 } from '../solana/layout';
import type { Instruction } from '../solana/message';
import { TOKEN_ACCOUNT_BYTES, createTokenAccount, transferSol } from '../solana/tokens';
import { SOLANA_CHAIN, isNative, rawAddress, refuse } from './ask';
import type { BridgeAsk, BridgeName, BridgeOffer } from './ask';
import { debridgeChain, debridgeTerms } from './debridge';
import type { BridgeEnds } from './ends';
import { mayanRandom, mayanTerms, mayanWormhole } from './mayan';
import { relayOrder } from './relay';

/**
 * Orders out of Solana. The one-time key holds the coin and nothing else: it signs for the coin, and the payer's
 * signature covers the transaction's fee and everything that costs SOL (ADR-0072 C8). Each instruction is written here;
 * a bridge's server only gives the price.
 */
export interface SolanaOrderOptions {
  payer: SolanaAddress;
  /** What an account of so many bytes has to hold, in lamports. */
  rent: (bytes: number) => bigint;
  /** The amount the answer is about, when it was asked with a rounded one. */
  asked?: bigint;
  /** Tells two otherwise equal orders of deBridge apart. */
  nonce?: bigint;
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const be = (value: bigint | number, bytes: number) => bigIntToBytesBE(BigInt(value), bytes);
const signer = (address: SolanaAddress) => ({ address, signer: true, writable: true });
const writable = (address: SolanaAddress) => ({ address, writable: true });
const readonly = (address: SolanaAddress) => ({ address });
/** The first eight bytes of an instruction of a program written with Anchor. */
const named = (name: string) => sha256(utf8(`global:${name}`)).slice(0, 8);

const RELAY = {
  program: fromBase58('99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2'),
  state: fromBase58('Dodg2HifwU8rmaVVyMyUZDGTRbqAJTyVYxXPwcbNpBKc'),
  vault: fromBase58('7uTT8Xi5RWXzy7h9XL244GRgEycDYDhLjr3ZyNdXi8pZ'),
};

function relayInstructions(ask: BridgeAsk, answer: unknown): Instruction[] {
  const { id } = relayOrder(ask, answer);
  const { sender, give } = ask;
  return [
    {
      program: RELAY.program,
      accounts: [
        readonly(RELAY.state),
        signer(sender),
        readonly(sender),
        readonly(RELAY.vault),
        readonly(give),
        writable(tokenAccountOf(sender, give, TOKEN_PROGRAM)),
        writable(tokenAccountOf(RELAY.vault, give, TOKEN_PROGRAM)),
        readonly(TOKEN_PROGRAM),
        readonly(ASSOCIATED_TOKEN_PROGRAM),
        readonly(SYSTEM_PROGRAM),
      ],
      data: concatBytes(named('deposit_token'), u64(ask.amount), fromHex(id)),
    },
  ];
}

const MAYAN = {
  program: fromBase58('mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny'),
  feeManager: fromBase58('5VtQHnhs2pfVEr68qQsbTRwKh4JV5GTu9mBHgHFxpHeQ'),
};
const NOBODY = new Uint8Array(32);
const SIMPLE_ORDER = 1;
/** Of the account an order opens, next to the one its coins wait in. */
const MAYAN_ORDER_BYTES = 10;
const TRANSFER = 3;

function mayanInstructions(
  ask: BridgeAsk,
  answer: unknown,
  { payer, rent, asked }: SolanaOrderOptions,
): Instruction[] {
  const terms = mayanTerms(ask, answer, asked);
  const { sender, give, amount } = ask;
  const chain = mayanWormhole(ask.toChain);
  const receiver = fromHex(ask.receiver);
  const take = fromHex(ask.take);
  const random = fromHex(mayanRandom(terms));
  const shares = Uint8Array.of(0, terms.protocolBps, terms.auctionMode);

  // The order's hash, which its account on Solana is named by, has its numbers the other way round.
  const hash = keccak256(
    concatBytes(
      u8(SIMPLE_ORDER),
      keyBytes(sender),
      be(mayanWormhole(SOLANA_CHAIN), 2),
      keyBytes(give),
      receiver,
      be(chain, 2),
      take,
      be(terms.least, 8),
      be(0, 8),
      be(terms.cancelFee, 8),
      be(terms.refundFee, 8),
      be(terms.deadline, 8),
      NOBODY,
      shares,
      random,
      NOBODY,
    ),
    'bytes',
  );
  const state = programAddress(MAYAN.program, ['STATE_SOURCE', hash, u16(chain)]).address;
  const vault = tokenAccountOf(state, give, TOKEN_PROGRAM);
  return [
    createTokenAccount(payer, state, give),
    // The key opens the order itself, so that the payer's signature reaches no program but Solana's own.
    transferSol(payer, sender, rent(MAYAN_ORDER_BYTES)),
    {
      program: TOKEN_PROGRAM,
      accounts: [
        writable(tokenAccountOf(sender, give, TOKEN_PROGRAM)),
        writable(vault),
        { address: sender, signer: true },
      ],
      data: concatBytes(u8(TRANSFER), u64(amount)),
    },
    {
      program: MAYAN.program,
      accounts: [
        readonly(sender),
        signer(sender),
        writable(state),
        writable(vault),
        writable(tokenAccountOf(sender, give, TOKEN_PROGRAM)),
        readonly(MAYAN.program),
        readonly(give),
        readonly(MAYAN.feeManager),
        readonly(TOKEN_PROGRAM),
        readonly(SYSTEM_PROGRAM),
      ],
      data: concatBytes(
        named('init_order'),
        u64(amount),
        // Neither a wrapped coin to open nor a fee for the one who sends it.
        u8(0),
        u64(0n),
        receiver,
        u16(chain),
        take,
        u64(terms.least),
        u64(0n),
        u64(terms.cancelFee),
        u64(terms.refundFee),
        u64(terms.deadline),
        NOBODY,
        shares,
        random,
      ),
    },
  ];
}

const DEBRIDGE = fromBase58('src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4');
const CREATE_ORDER = Uint8Array.of(0x82, 0x83, 0x62, 0xbe, 0x28, 0xce, 0x44, 0x32);
/** Of the accounts an order opens: its state and the count of the key's orders. Its wallet is a token account. */
const ORDER_BYTES = [176, 16];
const NONE = u8(0);
const SOME = u8(1);
const BPS = 10_000n;

const debridgeAccount = (...seeds: (string | Uint8Array)[]) =>
  programAddress(DEBRIDGE, seeds).address;
/** With its length before it, in one byte for the order's hash and in four for the call. */
const short = (bytes: Uint8Array) => concatBytes(u8(bytes.length), bytes);
const long = (bytes: Uint8Array) => concatBytes(u16(bytes.length), u16(0), bytes);

function debridgeInstructions(
  ask: BridgeAsk,
  answer: unknown,
  { payer, rent, asked, nonce = randomNonce() }: SolanaOrderOptions,
): Instruction[] {
  const terms = debridgeTerms(ask, answer, asked);
  const { sender, give, amount } = ask;
  const key = keyBytes(sender);
  const chain = be(debridgeChain(ask.toChain), 32);
  const take = fromHex(rawAddress(ask.toChain, ask.take));
  const receiver = fromHex(rawAddress(ask.toChain, ask.receiver));
  const authority = fromHex(terms.authority);
  const solver = fromHex(terms.solver);
  const wants = be(terms.arrives, 32);

  const id = keccak256(
    concatBytes(
      be(nonce, 8),
      short(key),
      be(debridgeChain(SOLANA_CHAIN), 32),
      short(keyBytes(give)),
      be(amount - (amount * terms.shareBps) / BPS, 32),
      chain,
      short(take),
      wants,
      short(receiver),
      short(key),
      short(authority),
      short(solver),
      short(new Uint8Array(0)),
      NONE,
    ),
    'bytes',
  );
  const lent =
    terms.fixed +
    rent(TOKEN_ACCOUNT_BYTES) +
    ORDER_BYTES.reduce((sum, bytes) => sum + rent(bytes), 0n);
  return [
    transferSol(payer, sender, lent),
    {
      program: DEBRIDGE,
      accounts: [
        signer(sender),
        writable(debridgeAccount('STATE')),
        readonly(give),
        writable(debridgeAccount('GIVE_ORDER_STATE', id)),
        readonly(debridgeAccount('AUTHORIZED_NATIVE_SENDER', chain)),
        writable(tokenAccountOf(sender, give, TOKEN_PROGRAM)),
        writable(debridgeAccount('GIVE_ORDER_WALLET', id)),
        writable(debridgeAccount('NONCE', key)),
        writable(debridgeAccount('FEE_LEDGER_WALLET', keyBytes(give))),
        readonly(SYSTEM_PROGRAM),
        readonly(TOKEN_PROGRAM),
        readonly(ASSOCIATED_TOKEN_PROGRAM),
      ],
      data: concatBytes(
        CREATE_ORDER,
        u64(amount),
        chain,
        long(take),
        wants,
        long(receiver),
        NONE,
        key,
        NONE,
        long(authority),
        solver.length ? concatBytes(SOME, long(solver)) : NONE,
        NONE,
        SOME,
        new Uint8Array(4),
        u64(nonce),
        long(new Uint8Array(0)),
      ),
    },
  ];
}

const randomNonce = () =>
  new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigUint64(0);

/** The programs that take an order out of Solana. */
export const BRIDGE_SOURCES = [RELAY.program, MAYAN.program, DEBRIDGE];

/** The instructions with which a one-time key on Solana takes the offer. */
export function bridgeInstructions(
  bridge: BridgeName,
  ask: BridgeAsk,
  answer: unknown,
  options: SolanaOrderOptions,
): Instruction[] {
  if (ask.fromChain !== SOLANA_CHAIN || isNative(ask.give))
    return refuse('That does not leave Solana as a token.');
  switch (bridge) {
    case 'relay':
      return relayInstructions(ask, answer);
    case 'mayan':
      return mayanInstructions(ask, answer, options);
    case 'debridge':
      return debridgeInstructions(ask, answer, options);
    case 'lifi':
      return refuse('LI.FI carries nothing out of Solana that can be checked.');
  }
}

/** Where an order of Mayan names what it keeps: for calling the order off, and for bringing its money back. */
const MAYAN_FEES_AT = 107;
/**
 * The SOL of deBridge's own accounts for an order, which goes to the key with the fixed part when the order is called
 * back. So it was for orders in January 2027. Nobody promised it, so the fixed part alone is waited for as well.
 */
const DEBRIDGE_ACCOUNTS_BACK = 3_553_380n;

/** What a key on Solana gets back when nobody fills its order, which `bridgeInstructions` wrote. */
function returnsOf(
  bridge: BridgeName,
  { give: token, amount }: BridgeAsk,
  order: readonly Instruction[],
  fixed: bigint,
): BridgeEnds['returns'] {
  if (bridge === 'debridge')
    return [
      { token, amounts: [amount] },
      { token: zeroHash, amounts: [fixed + DEBRIDGE_ACCOUNTS_BACK, fixed] },
    ];
  const placed = bridge === 'mayan' && order.find(({ program }) => program === MAYAN.program);
  if (!placed) return [];
  const view = new DataView(placed.data.buffer, placed.data.byteOffset + MAYAN_FEES_AT);
  const [cancelFee, refundFee] = [view.getBigUint64(0, true), view.getBigUint64(8, true)];
  const most = amount - refundFee;
  const amounts = [most, most - cancelFee].filter((left) => left > 0n);
  return amounts.length > 0 ? [{ token, amounts }] : [];
}

/** Where the money of an order that leaves Solana can end. */
export function solanaEnds(
  bridge: BridgeName,
  {
    ask,
    order,
    offer: { arrives, least, fixed },
  }: {
    ask: BridgeAsk;
    order: readonly Instruction[];
    offer: Pick<BridgeOffer, 'arrives' | 'least' | 'fixed'>;
  },
): BridgeEnds {
  return {
    arrives: arrives > least ? [arrives, least] : [least],
    returns: returnsOf(bridge, ask, order, fixed),
  };
}
