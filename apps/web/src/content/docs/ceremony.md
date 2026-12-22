---
title: Setup ceremony
description: What the trusted setup ceremony is, why it matters, and how to check its result.
slug: ceremony
group:
order: 9
updated: 2026-12-22
---

# Setup ceremony

Moor's proofs need a one-time setup for its circuit. Whoever makes that setup handles a secret that could forge
proofs, so it was split across many people: each one added their own randomness and threw it away. The setup has two
phases, and the keys are safe as long as each phase had at least one person who was honest and destroyed what they
added. Both phases include contributors from outside Moor.

The ceremony finished on 17 December 2026 and takes no more contributions. The first phase accepted 21 and the second
accepted 47. Each phase closed with a public random value from a drand round.

## What is published

The [transcript](https://github.com/moor-cash/moorcash-ceremony/blob/main/TRANSCRIPT.md) lists every accepted
contribution in order, with its hash, the contributor's name or "anonymous", and the file's hash. The code that checked
each upload against the circuit is in the [ceremony repository](https://github.com/moor-cash/moorcash-ceremony).

The coordinator never saw anyone's randomness, which stayed on each contributor's own device. At most it could have refused
or reordered contributions, and the transcript shows the order.

## Checking the result

Anyone can check the final keys with snarkjs, using the commands in the ceremony repository. If you took
part, the hash your browser showed you is in the transcript.
