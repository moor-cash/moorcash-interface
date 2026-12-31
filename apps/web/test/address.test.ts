import { describe, expect, it } from 'vitest';

import { evmAddressProblem, isEvmAddress } from '../src/lib/address';
import { tokenAddressText } from '../src/lib/addressText';
import { shortAddress } from '../src/lib/tokenRows';

const CHECKSUMMED = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

describe('evmAddressProblem', () => {
  it('accepts a checksummed address and an all-lowercase one', () => {
    expect(evmAddressProblem(CHECKSUMMED)).toBeNull();
    expect(evmAddressProblem(CHECKSUMMED.toLowerCase())).toBeNull();
    expect(isEvmAddress(CHECKSUMMED)).toBe(true);
  });

  it('rejects the zero address, however it is written', () => {
    expect(evmAddressProblem('0x0000000000000000000000000000000000000000')).toBe('zero');
    expect(isEvmAddress('0x0000000000000000000000000000000000000000')).toBe(false);
  });

  it('rejects mixed case that fails the checksum', () => {
    expect(evmAddressProblem('0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266')).toBe('checksum');
    expect(evmAddressProblem('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92267')).toBe('checksum');
  });

  it('rejects anything that is not 0x and 40 hex characters', () => {
    expect(evmAddressProblem('0x1234')).toBe('format');
    expect(evmAddressProblem(`${CHECKSUMMED}0`)).toBe('format');
    expect(evmAddressProblem(CHECKSUMMED.slice(2))).toBe('format');
  });
});

describe('a token address as a row shows it', () => {
  it('keeps both ends', () => {
    expect(shortAddress('0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168')).toBe('0x5fc5...d168');
  });
  it('writes one on Solana as people there do', () => {
    const usdc = '0x86fcd25867af83b0b779d827983e052801ad0ededde098032882c6b14b0bbcf4';
    expect(tokenAddressText(usdc)).toBe('A5wEEs5abyGcnpiwL43y1VVKG8GsoitgNjSrKeAxMP2s');
    expect(shortAddress(usdc)).toBe('A5wEEs...MP2s');
    // Every zero byte in front is a 1.
    expect(tokenAddressText(`0x0000${'01'.repeat(30)}`)).toMatch(/^11[2-9A-Za-z]/);
    expect(tokenAddressText(`0x${'00'.repeat(32)}`)).toBe('1'.repeat(32));
  });
});
