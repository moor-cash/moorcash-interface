# @moor/shielded

The client side of the MOOR shielded pool: keys derived from a wallet signature, MOOR addresses, note encryption,
scanning, join-split transactions and the proof worker the app runs in the browser. Experimental. The caller supplies
the proving key; the app uses the final one from the setup ceremony.

This is a source copy from [moor-cash/moorcash-core](https://github.com/moor-cash/moorcash-core), which also runs it end to end
against a local chain with the real contracts. Change it there first, then copy `src` here.
