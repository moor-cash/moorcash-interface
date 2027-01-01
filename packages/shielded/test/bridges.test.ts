import { base58 } from '@scure/base';
import { decodeFunctionData, encodeFunctionData, pad, parseAbi, zeroAddress, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { BridgeRefusal, bridgeQuestion, bridgeSteps, priceAsk, readOffer } from '../src/bridges';
import type { BridgeAsk, BridgeName } from '../src/bridges';
import { toHex } from '../src/bytes';
import { changed, recorded, text } from './recorded-bridges';

const STRANGER = `0x${'66'.repeat(20)}`;
const word = (address: string) => pad(address.toLowerCase() as Hex);
const solana = (address: string) => toHex(base58.decode(address));

const BASE_USDC = word('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
const BNB_USDC = word('0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d');
const USDG = word('0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168');
const SOLANA_USDC = solana('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const ONE = word('0x1111111111111111111111111111111111111111');
const TWO = word('0x2222222222222222222222222222222222222222');

/** deBridge's own key for orders nobody filled. */
const CALLS_BACK = '0x0746e7e4d15f30885616b4ac3d274393354e80c0';

const HUNDRED = 100_000_000n;
const ask = (changes: Partial<BridgeAsk> = {}): BridgeAsk => ({
  fromChain: 8453,
  toChain: 56,
  give: BASE_USDC,
  take: BNB_USDC,
  takeDecimals: 18,
  amount: HUNDRED,
  sender: ONE,
  receiver: TWO,
  arrival: TWO,
  ...changes,
});

const relay = recorded('relay-base-robinhood');
const relayAsk = ask({
  toChain: 4663,
  take: USDG,
  takeDecimals: 6,
  sender: word(relay.sender),
  receiver: word(relay.receiver),
  arrival: word(relay.receiver),
});
const mayan = recorded('mayan-base-bnb');
const debridge = recorded('debridge-base-robinhood');
const debridgeAsk = ask({ toChain: 4663, take: USDG, takeDecimals: 6 });
const lifi = recorded('lifi-base-bnb');
const lifiAsk = ask({
  sender: word(lifi.sender),
  receiver: word(lifi.receiver),
  arrival: word(lifi.receiver),
});

const approve = parseAbi(['function approve(address spender, uint256 amount)']);
const refusal = (bridge: BridgeName, of: BridgeAsk, answer: unknown) => () =>
  readOffer(bridge, of, answer);

describe('the question about a price', () => {
  it('rounds the amount down to two digits and makes the addresses up', () => {
    const real = ask({ amount: 1_234_567_890n });
    const asked = priceAsk(real);
    expect(asked.amount).toBe(1_200_000_000n);
    expect([asked.sender, asked.receiver, asked.arrival]).not.toContain(real.sender);
    expect([asked.sender, asked.receiver, asked.arrival]).not.toContain(real.receiver);
    expect(asked.sender.slice(0, 26)).toBe(`0x${'0'.repeat(24)}`);
    expect(asked.receiver).toBe(asked.arrival);
    expect(priceAsk(real).sender).not.toBe(asked.sender);
    expect({ ...asked, amount: 0n, sender: '', receiver: '', arrival: '' }).toEqual({
      ...real,
      amount: 0n,
      sender: '',
      receiver: '',
      arrival: '',
    });
  });

  it('keeps an amount of one or two digits', () => {
    expect(priceAsk(ask({ amount: 7n })).amount).toBe(7n);
    expect(priceAsk(ask({ amount: 42n })).amount).toBe(42n);
  });

  it('carries nothing of the crossing to the bridge but chains, tokens and the rounded amount', () => {
    const real = ask({ amount: 1_234_567_890n });
    for (const bridge of ['relay', 'mayan', 'debridge', 'lifi'] as const) {
      const { url, body } = bridgeQuestion(bridge, priceAsk(real))!;
      const sent = `${url} ${JSON.stringify(body ?? '')}`.toLowerCase();
      for (const secret of ['1234567890', real.sender.slice(26), real.receiver.slice(26)])
        expect(sent).not.toContain(secret);
      expect(sent).toContain('1200000000');
    }
  });

  it('goes to the path Relay keeps, with nothing in it that Relay refuses there', () => {
    const { url, body } = bridgeQuestion('relay', ask({}))!;
    expect(url).toBe('https://api.relay.link/quote/v3');
    for (const gone of ['useExternalLiquidity', 'useFallbacks', 'protocolVersion', 'useRebalancer'])
      expect(body).not.toHaveProperty(gone);
    expect(body).toMatchObject({ explicitDeposit: true, includeProtocolData: true });
  });

  it('is not put to a bridge that does not go there', () => {
    expect(bridgeQuestion('mayan', ask({ toChain: 4663, take: USDG }))).toBeNull();
    expect(bridgeQuestion('mayan', ask({ fromChain: 4663, give: USDG }))).toBeNull();
    expect(bridgeQuestion('mayan', ask({ give: zeroHash }))).toBeNull();
    expect(bridgeQuestion('lifi', ask({ fromChain: 101, give: SOLANA_USDC }))).toBeNull();
    expect(bridgeQuestion('lifi', ask({ toChain: 101, take: SOLANA_USDC }))).toBeNull();
    expect(bridgeQuestion('relay', ask({ toChain: 10 }))).toBeNull();
    expect(bridgeQuestion('relay', ask({ toChain: 8453 }))).toBeNull();
  });
});

describe('Relay', () => {
  it('reads what arrives and the least of it', () => {
    expect(readOffer('relay', relayAsk, relay.answer)).toMatchObject({
      bridge: 'relay',
      arrives: 99_923_091n,
      least: 97_924_630n,
      fixed: 0n,
      seconds: 1,
    });
  });

  it('pays into its contract under the order it was shown', () => {
    const steps = bridgeSteps('relay', relayAsk, relay.answer, { follows: false });
    const depository = '0x4cd00e387622c35bddb9b4c962c136462338bc31';
    expect(steps).toHaveLength(2);
    expect(steps[0]!.target.toLowerCase()).toBe(`0x${BASE_USDC.slice(26)}`);
    expect(decodeFunctionData({ abi: approve, data: steps[0]!.data }).args).toEqual([
      expect.stringMatching(new RegExp(depository, 'i')),
      HUNDRED,
    ]);
    const theirs = text(relay.answer, 'steps.1.items.0.data.data');
    expect(steps[1]).toMatchObject({ value: 0n, data: theirs, fills: [] });
    expect(steps[1]!.target.toLowerCase()).toBe(depository);
  });

  it('pays in all that a sale brought, and never less than was asked about', () => {
    const steps = bridgeSteps('relay', relayAsk, relay.answer, { follows: true });
    const token = `0x${BASE_USDC.slice(26)}`;
    const fill = { keep: 0n, numerator: 1n, denominator: 1n, minimum: HUNDRED };
    expect(steps.map((s) => s.fills.map((f) => ({ ...f, token: f.token.toLowerCase() })))).toEqual([
      [{ ...fill, token, offset: 36n }],
      [{ ...fill, token, offset: 68n }],
    ]);
  });

  it.each<[string, string, unknown]>([
    ['another receiver', 'orderData.output.payments.0.recipient', STRANGER],
    ['another token', 'orderData.output.payments.0.currency', STRANGER],
    ['another chain', 'orderData.output.chainId', 'base'],
    ['less than it says', 'orderData.output.payments.0.minimumAmount', '1'],
    ['a refund to a stranger', 'orderData.inputs.0.refunds.0.recipient', STRANGER],
    ['no refund', 'orderData.inputs.0.refunds', []],
    ['a call of its own', 'orderData.output.calls', ['0x1234']],
    ['another amount', 'orderData.inputs.0.payment.amount', '200000000'],
    ['another order id', 'orderId', zeroHash],
  ])('refuses an order with %s', (_, path, value) => {
    const answer = changed(relay.answer, `protocol.v2.${path}`, value);
    expect(refusal('relay', relayAsk, answer)).toThrow(BridgeRefusal);
  });

  it('refuses an order for somebody else even when its id is right', () => {
    expect(refusal('relay', { ...relayAsk, receiver: ONE, arrival: ONE }, relay.answer)).toThrow(
      BridgeRefusal,
    );
    expect(refusal('relay', { ...relayAsk, amount: HUNDRED + 1n }, relay.answer)).toThrow(
      BridgeRefusal,
    );
    expect(refusal('relay', { ...relayAsk, take: BASE_USDC }, relay.answer)).toThrow(BridgeRefusal);
  });

  it('reads an order out of Solana', () => {
    const { sender, answer } = recorded('relay-solana-base');
    const receiver = word(text(answer, 'protocol.v2.orderData.output.payments.0.recipient'));
    const of = ask({
      fromChain: 101,
      toChain: 8453,
      give: SOLANA_USDC,
      take: BASE_USDC,
      takeDecimals: 6,
      sender: solana(sender),
      receiver,
      arrival: receiver,
    });
    expect(readOffer('relay', of, answer)).toMatchObject({
      arrives: 99_956_634n,
      least: 99_656_765n,
    });
  });
});

describe('Mayan', () => {
  const swift = parseAbi([
    'function createOrderWithToken(address tokenIn, uint256 amountIn, (uint8 payloadType, bytes32 trader, bytes32 destAddr, uint16 destChainId, bytes32 referrerAddr, bytes32 tokenOut, uint64 minAmountOut, uint64 gasDrop, uint64 cancelFee, uint64 refundFee, uint64 deadline, uint8 referrerBps, uint8 auctionMode, bytes32 random) params, bytes customPayload)',
  ]);

  it('reads an offer that is its own least, and good until five minutes before it ends', () => {
    expect(readOffer('mayan', ask(), mayan.answer)).toMatchObject({
      bridge: 'mayan',
      arrives: 99_945_306_620_000_000_000n,
      least: 99_945_306_620_000_000_000n,
      fixed: 0n,
      seconds: 7,
      until: 1_798_792_714 - 300,
    });
  });

  it('writes the order itself: the account is the trader and the receiver is ours', () => {
    const [, order] = bridgeSteps('mayan', ask(), mayan.answer, { follows: false });
    expect(order!.target).toBe('0x40fFE85A28DC9993541449464d7529a922142960');
    const { functionName, args } = decodeFunctionData({ abi: swift, data: order!.data });
    expect(functionName).toBe('createOrderWithToken');
    expect(args[1]).toBe(HUNDRED);
    expect(args[2]).toMatchObject({
      payloadType: 1,
      trader: ONE,
      destAddr: TWO,
      destChainId: 4,
      referrerAddr: zeroHash,
      tokenOut: BNB_USDC,
      minAmountOut: 9_994_530_662n,
      gasDrop: 0n,
      referrerBps: 0,
      auctionMode: 3,
      deadline: 1_798_792_714n,
    });
  });

  it('brings SOL itself, which it calls by the zero address of the other chains', () => {
    const toSol = ask({ toChain: 101, take: zeroHash, takeDecimals: 9, amount: 59_000_000n });
    const { answer } = recorded('mayan-base-sol');
    expect(readOffer('mayan', toSol, answer).arrives).toBe(973_797_440n);
    const [, order] = bridgeSteps('mayan', toSol, answer, { follows: false });
    const { args } = decodeFunctionData({ abi: swift, data: order!.data });
    expect(args[2]).toMatchObject({
      ...{ destChainId: 1, tokenOut: zeroHash, minAmountOut: 97_379_744n },
    });
    const toDollars = { ...toSol, take: SOLANA_USDC, takeDecimals: 6 };
    expect(refusal('mayan', toDollars, answer)).toThrow(BridgeRefusal);
  });

  it('asks for more in proportion when a sale brought more', () => {
    const [approval, order] = bridgeSteps('mayan', ask(), mayan.answer, { follows: true });
    const part = { keep: 0n, numerator: 1n, denominator: 1n, minimum: HUNDRED };
    expect(approval!.fills).toMatchObject([{ ...part, offset: 36n }]);
    expect(order!.fills).toMatchObject([
      { ...part, offset: 36n },
      { numerator: 9_994_530_662n, denominator: HUNDRED, minimum: 9_994_530_662n, offset: 260n },
    ]);
    // The places the fills write to are the amounts of the call.
    const at = (offset: number) =>
      BigInt(`0x${order!.data.slice(2 + offset * 2, 66 + offset * 2)}`);
    expect([at(36), at(260)]).toEqual([HUNDRED, 9_994_530_662n]);
  });

  it('follows from a price for a smaller amount', () => {
    const real = ask({ amount: 123_456_789n });
    expect(readOffer('mayan', real, mayan.answer, HUNDRED).arrives).toBe(
      ((9_994_530_662n * 123_456_789n) / HUNDRED) * 10n ** 10n,
    );
  });

  it.each<[string, string, unknown]>([
    ['another contract', 'swiftMayanContract', STRANGER],
    ['a sale before it', 'swiftInputContract', STRANGER],
    ['another amount', 'effectiveAmountIn64', '99000000'],
    ['nothing to arrive', 'minAmountOutBaseUnits', '0'],
    ['an amount that is no number', 'minAmountOutBaseUnits', '1e20'],
    ['another kind of order', 'swiftVersion', 'V1'],
    ['another chain', 'toChain', 'base'],
    ['another token', 'toToken.contract', STRANGER],
  ])('refuses an offer with %s', (_, path, value) => {
    const answer = changed(mayan.answer, `quotes.0.${path}`, value);
    expect(refusal('mayan', ask(), answer)).toThrow(BridgeRefusal);
  });
});

describe('deBridge', () => {
  const ORDER =
    '(address giveTokenAddress, uint256 giveAmount, bytes takeTokenAddress, uint256 takeAmount, uint256 takeChainId, bytes receiverDst, address givePatchAuthoritySrc, bytes orderAuthorityAddressDst, bytes allowedTakerDst, bytes externalCall, bytes allowedCancelBeneficiarySrc) order';
  const dln = parseAbi([
    `function createOrder(${ORDER}, bytes affiliateFee, uint32 referralCode, bytes permitEnvelope) payable`,
  ]);
  const theirs = parseAbi([
    `function createSaltedOrder(${ORDER}, uint64 salt, bytes affiliateFee, uint32 referralCode, bytes permitEnvelope, bytes metadata) payable`,
  ]);

  it('counts the fixed part apart from what arrives', () => {
    expect(readOffer('debridge', debridgeAsk, debridge.answer)).toMatchObject({
      bridge: 'debridge',
      arrives: 99_784_511n,
      least: 99_784_511n,
      fixed: 1_000_000_000_000_000n,
      seconds: 1,
    });
  });

  it('writes the order itself, naming the solver that gave the price', () => {
    const steps = bridgeSteps('debridge', debridgeAsk, debridge.answer, { follows: false });
    expect(steps[1]!.target).toBe('0xeF4fB24aD0916217251F553c0596F8Edc630EB66');
    expect(steps[1]!.value).toBe(1_000_000_000_000_000n);
    const { args } = decodeFunctionData({ abi: dln, data: steps[1]!.data });
    const order = args[0];
    expect(order).toMatchObject({
      giveAmount: HUNDRED,
      takeTokenAddress: `0x${USDG.slice(26)}`,
      takeAmount: 99_784_511n,
      takeChainId: 4663n,
      receiverDst: `0x${TWO.slice(26)}`,
      orderAuthorityAddressDst: CALLS_BACK,
      externalCall: '0x',
      allowedCancelBeneficiarySrc: `0x${ONE.slice(26)}`,
    });
    expect(order.allowedTakerDst).toMatch(/^0x[0-9a-f]{40}$/);
    expect(text(debridge.answer, 'tx.data')).toContain(order.allowedTakerDst.slice(2));
    expect(args.slice(1)).toEqual(['0x', 0, '0x']);
  });

  describe('to Solana', () => {
    const { answer, receiver } = recorded('debridge-base-solana');
    const there = ask({
      ...{ toChain: 101, take: SOLANA_USDC, takeDecimals: 6 },
      ...{ receiver: solana(receiver), arrival: pad('0x33') },
    });
    const orderFrom = (given: unknown) => {
      const steps = bridgeSteps('debridge', there, given, { follows: false });
      return decodeFunctionData({ abi: dln, data: steps[1]!.data }).args[0];
    };

    it('lets the bridge call back what nobody filled', () => {
      expect(orderFrom(answer)).toMatchObject({
        orderAuthorityAddressDst: solana('CjP5XNYCCkDTkvRJQ8knTYTKT6EAqTTxm8A6eM899yFH'),
        receiverDst: there.receiver,
      });
    });

    it('keeps that to the arrival when anybody may fill it, since there it could also lower the amount', () => {
      const data = text(answer, 'tx.data') as Hex;
      const { args } = decodeFunctionData({ abi: theirs, data });
      const order = { ...args[0], allowedTakerDst: '0x' as Hex };
      const open = encodeFunctionData({ abi: dln, args: [order, '0x', 0, '0x'] });
      expect(orderFrom(changed(answer, 'tx.data', open))).toMatchObject({
        orderAuthorityAddressDst: there.arrival,
      });
    });
  });

  it('asks for more in proportion when a sale brought more', () => {
    const [, order] = bridgeSteps('debridge', debridgeAsk, debridge.answer, { follows: true });
    expect(order!.fills).toMatchObject([
      { numerator: 1n, denominator: 1n, minimum: HUNDRED, offset: 164n },
      { numerator: 99_784_511n, denominator: HUNDRED, minimum: 99_784_511n, offset: 228n },
    ]);
    const at = (offset: number) =>
      BigInt(`0x${order!.data.slice(2 + offset * 2, 66 + offset * 2)}`);
    expect([at(164), at(228)]).toEqual([HUNDRED, 99_784_511n]);
  });

  it('sends the native coin and the fixed part together', () => {
    const answer = changed(debridge.answer, 'estimation.srcChainTokenIn.address', zeroAddress);
    const [order] = bridgeSteps('debridge', { ...debridgeAsk, give: zeroHash }, answer, {
      follows: true,
      keepNative: 7n,
    });
    const fixed = 1_000_000_000_000_000n;
    expect(order!.fills).toMatchObject([
      { keep: 7n, offset: 2n ** 256n - 1n, minimum: HUNDRED + fixed },
      { keep: 7n + fixed, offset: 164n, minimum: HUNDRED },
      { keep: 7n + fixed, offset: 228n, minimum: 99_784_511n },
    ]);
  });

  it.each<[string, string, unknown]>([
    ['another token', 'estimation.dstChainTokenOut.address', STRANGER],
    ['another chain', 'estimation.dstChainTokenOut.chainId', 1],
    ['another amount', 'estimation.srcChainTokenIn.amount', '1'],
    ['nothing to arrive', 'estimation.dstChainTokenOut.recommendedAmount', '0'],
    ['a fixed part that is no number', 'fixFee', '-1'],
    ['a call that cannot be read', 'tx.data', '0x12345678'],
  ])('refuses an offer with %s', (_, path, value) => {
    const answer = changed(debridge.answer, path, value);
    expect(refusal('debridge', debridgeAsk, answer)).toThrow(BridgeRefusal);
  });

  it('says so when the amount is too small', () => {
    expect(refusal('debridge', debridgeAsk, { errorId: 'ERROR_LOW_GIVE_AMOUNT' })).toThrow(
      BridgeRefusal,
    );
  });
});

describe('LI.FI', () => {
  it('takes the least from the call itself', () => {
    const offer = readOffer('lifi', lifiAsk, lifi.answer);
    expect(offer).toMatchObject({ bridge: 'lifi', fixed: 0n, seconds: 1 });
    expect(offer.arrives).toBe(offer.least);
    expect(Number(offer.least) / 1e18).toBeCloseTo(99.737, 3);
  });

  it('makes its call with the exact amount, and refuses one that is not known yet', () => {
    const [approval, call] = bridgeSteps('lifi', lifiAsk, lifi.answer, { follows: false });
    expect(decodeFunctionData({ abi: approve, data: approval!.data }).args).toEqual([
      '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
      HUNDRED,
    ]);
    expect(call).toMatchObject({
      target: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
      value: 0n,
      data: text(lifi.answer, 'transactionRequest.data'),
      fills: [],
    });
    expect(() => bridgeSteps('lifi', lifiAsk, lifi.answer, { follows: true })).toThrow(
      BridgeRefusal,
    );
  });

  it.each<[string, Partial<BridgeAsk>]>([
    ['another receiver', { receiver: ONE }],
    ['another sender, who would be paid a refund', { sender: TWO }],
    ['another token', { take: USDG }],
    ['another chain', { toChain: 1 }],
    ['another amount', { amount: HUNDRED * 2n }],
  ])('refuses a call for %s', (_, changes) => {
    expect(refusal('lifi', { ...lifiAsk, ...changes }, lifi.answer)).toThrow(BridgeRefusal);
  });

  it('refuses a route that only names a deposit address, and a call to another contract', () => {
    const robinhood = recorded('lifi-robinhood-base');
    const of = ask({
      fromChain: 4663,
      toChain: 8453,
      give: USDG,
      take: BASE_USDC,
      takeDecimals: 6,
      sender: word(robinhood.sender),
      receiver: word(robinhood.receiver),
      arrival: word(robinhood.receiver),
    });
    expect(refusal('lifi', of, robinhood.answer)).toThrow(BridgeRefusal);
    const answer = changed(lifi.answer, 'transactionRequest.to', STRANGER);
    expect(refusal('lifi', lifiAsk, answer)).toThrow(BridgeRefusal);
  });

  describe('an intent', () => {
    const intent = recorded('lifi-robinhood-ethereum');
    const of = ask({
      fromChain: 4663,
      toChain: 1,
      give: USDG,
      take: word('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'),
      takeDecimals: 6,
      sender: word(intent.sender),
      receiver: word(intent.receiver),
      arrival: word(intent.receiver),
    });
    const change = (from: string, to: string) => {
      const data = text(intent.answer, 'transactionRequest.data');
      expect(data).toContain(from);
      return changed(intent.answer, 'transactionRequest.data', data.replaceAll(from, to));
    };

    it('is taken with the oracles and the settler LI.FI publishes', () => {
      expect(readOffer('lifi', of, intent.answer).least).toBe(99_725_756n);
    });

    it.each([
      ['the oracle on this side', '00ab70c0a23c3959b9e6c804776c6c27c6a9d7b6'],
      ['the oracle on the other side', '940a87f18ceb24e58c447851cbb3a57c6fa8d52c'],
      ['the settler', '75220b7600c300005038432a0000f308e0000068'],
    ])('is refused with another address as %s', (_, published) => {
      expect(refusal('lifi', of, change(published, '66'.repeat(20)))).toThrow(BridgeRefusal);
    });
  });
});

describe('an answer that is no answer', () => {
  it.each(['relay', 'mayan', 'debridge', 'lifi'] as const)('%s', (bridge) => {
    for (const answer of [null, {}, [], 'x', { quotes: [] }, { message: 'Chain Disabled' }])
      expect(refusal(bridge, ask(), answer)).toThrow(BridgeRefusal);
  });
});
