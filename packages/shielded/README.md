# @moor/shielded

The client side of the MOOR shielded pool: keys derived from a wallet signature, MOOR addresses, note encryption,
scanning, join-split transactions and the proof worker the app runs in the browser. Experimental. The caller supplies
the proving key; the app uses the final one from the setup ceremony.

This is a source copy from [moor-cash/moorcash-core](https://github.com/moor-cash/moorcash-core), which also runs it end to end
against a local chain with the real contracts. Change it there first, then copy `src` here.

## The prover

`src/groth16.ts` makes the Groth16 proofs: it splits the work over a few workers, each running the kernel in
`src/groth16-kernel.wasm`, and checks the finished proof before anyone sees it. Where the kernel does not run, snarkjs makes
the proof, several times slower.

The kernel is the Rust crate in `prover`. Its result is in git, so building the app takes no Rust. After a change there:

```sh
cd packages/shielded
(cd prover && cargo test --release --locked)
node build-kernel.ts prover
```

CI repeats both on Windows and fails when the committed file is not what comes out.

## The scan

Finding an account's notes takes a scalar multiplication for every output of the pool, and its tree a hash for each. The
Rust crate in `scan-kernel` does both, about 30 times faster than JavaScript, in several workers (`src/note-finder.ts`).
Where it does not run, or does not compute what it should on this device, the same is done in JavaScript. It is built and
checked the way the prover is: `node build-kernel.ts scan-kernel`.

The start of a pool's history can come with the app, in parts of about a megabyte (`src/packed.ts`). Everyone gets the same
ones, and a scan takes them only once the pool has confirmed the root they lead to.
