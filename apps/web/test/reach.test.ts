import { describe, expect, it } from 'vitest';

import { reach } from '../src/home/reach';

describe('where Moor runs, on the home page', () => {
  it('counts the chains that are open and names them in the note', () => {
    expect(reach(['Robinhood Chain', 'Base', 'Ethereum', 'BNB Chain'])).toEqual({
      text: 'Live on 4 today.',
      tip: 'Robinhood Chain, Base, Ethereum and BNB Chain, with more to come. You pick the network in the token list.',
    });
  });

  it('names a chain that is alone', () => {
    expect(reach(['Robinhood Chain'])?.text).toBe('Live on Robinhood Chain today.');
  });

  it('says nothing while none is open', () => {
    expect(reach([])).toBeNull();
  });
});
