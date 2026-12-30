//! Which rows of the short list are an account's own: the row format of ../../src/pool-list.ts and the marks of
//! ../../src/marks.ts.

use std::array::from_fn;

use blake2b_simd::Params;
use chacha20poly1305::aead::{AeadInPlace, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};

use crate::ristretto::{times_each, Encoding, Scalar, TOGETHER};
use crate::seal::note_key;
use crate::{encoding, RECEIVED, SENT};

const KEY: usize = 32;
const SALT: usize = 8;
const MARK: usize = 4;
const CHECK: usize = 3;
const SIXTH_OUTPUT: u8 = 0x80;
/// What a note begins with before it is encrypted, up to the highest byte of its value, which is zero below 2^120.
const NOTE_START: [u8; 28] = {
    let mut start = [0; 28];
    start[0] = 2;
    start
};

/// How a row shows an output's owner that it is theirs.
enum Shown<'a> {
    /// The three bytes that owner can work out, with what they are tied to.
    Check { salt: &'a [u8], slot: u8, check: &'a [u8] },
    /// The first and last byte of that start, encrypted. One in 65,536 of the others pass for it as well.
    Start(&'a [u8]),
}

struct Output<'a> {
    row: usize,
    key: &'a [u8],
    shown: Shown<'a>,
}

fn own_mark(key: &[u8], salt: &[u8]) -> [u8; MARK] {
    let mut state = Params::new().hash_length(8).personal(b"MOOR_v1_OwnMark_").to_state();
    let hash = state.update(key).update(salt).finalize();
    from_fn(|i| hash.as_bytes()[i])
}

fn is_ours(output: &Output, shared: &Encoding) -> bool {
    let shared: [u8; KEY] = from_fn(|i| shared[i / 8].to_le_bytes()[i % 8]);
    let key = note_key(&shared, output.key);
    match output.shown {
        Shown::Check { salt, slot, check } => {
            let mut state = Params::new().hash_length(CHECK).personal(b"MOOR_v1_NoteChck").to_state();
            state.update(&key).update(salt).update(&[slot]).finalize().as_bytes() == check
        }
        Shown::Start(bytes) => {
            let mut start = NOTE_START;
            let sealed = ChaCha20Poly1305::new(&key).encrypt_in_place_detached(&Nonce::default(), &[], &mut start);
            sealed.is_ok() && [start[0], start[27]] == bytes
        }
    }
}

/// Writes to `out`, a byte for each row, the ways it is ours. None when the rows are not what they should be.
pub fn search(keys: &[u8; 64], mut rows: &[u8], out: &mut [u8]) -> Option<()> {
    let (incoming, marking) = keys.split_at(KEY);
    let scalar = Scalar::new(encoding(incoming));
    let mut waiting: Vec<Output> = Vec::with_capacity(TOGETHER + 8);
    let flush = |waiting: &mut Vec<Output>, out: &mut [u8]| {
        let points: Vec<Encoding> = waiting.iter().map(|output| encoding(output.key)).collect();
        let mut shared = vec![None; points.len()];
        times_each(&points, &scalar, &mut shared);
        for (output, shared) in waiting.drain(..).zip(&shared) {
            if shared.as_ref().is_some_and(|shared| is_ours(&output, shared)) {
                out[output.row] |= RECEIVED;
            }
        }
    };
    for row in 0..out.len() {
        let mut take = |bytes: usize| -> Option<&[u8]> {
            let (taken, rest) = (rows.get(..bytes)?, rows.get(bytes..)?);
            rows = rest;
            Some(taken)
        };
        out[row] = 0;
        let checked = match take(1)?[0] & !SIXTH_OUTPUT {
            0 => 0,
            1 => 1,
            2 => 4,
            3 => {
                for _ in 0..5 {
                    let (key, bytes) = take(KEY + 2)?.split_at(KEY);
                    waiting.push(Output { row, key, shown: Shown::Start(bytes) });
                }
                continue;
            }
            4 => {
                take(8)?;
                continue;
            }
            _ => return None,
        };
        let (salt, mark) = take(SALT + MARK)?.split_at(SALT);
        if own_mark(marking, salt) == mark {
            out[row] |= SENT;
        }
        for slot in 0..checked {
            let (key, check) = take(KEY + CHECK)?.split_at(KEY);
            waiting.push(Output { row, key, shown: Shown::Check { salt, slot, check } });
        }
        if waiting.len() >= TOGETHER {
            flush(&mut waiting, out);
        }
    }
    flush(&mut waiting, out);
    rows.is_empty().then_some(())
}
