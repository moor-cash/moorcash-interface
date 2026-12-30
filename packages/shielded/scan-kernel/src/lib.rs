//! The heavy arithmetic of reading a Moor pool, for WebAssembly with vector instructions: which outputs open with an
//! account's keys, and the nodes of the note tree.
//!
//! JavaScript owns everything else (../../src/scan-kernel.ts). An output this finds is opened and checked again there, so a
//! wrong yes costs time. A wrong no would hide money, which is what the tests are about, here and there.

mod curve_field;
#[allow(dead_code)]
#[path = "../../prover/src/field.rs"]
mod field;
mod ristretto;
mod rows;
mod seal;
#[allow(dead_code)]
#[path = "../../prover/src/simd.rs"]
mod simd;
mod tree;

use std::alloc::{alloc, dealloc, Layout};
use std::array::from_fn;
use std::slice;

use ristretto::{Encoding, Scalar, TOGETHER};
use seal::OUTPUT_BYTES;
use tree::{Hasher, Word, CONSTANTS};

/// An output opens for its recipient, or for its sender.
const RECEIVED: u8 = 1;
const SENT: u8 = 2;

fn layout(size: usize) -> Layout {
    Layout::from_size_align(size.max(1), 16).unwrap()
}

/// Memory for JavaScript to write to, or null when there is none left.
#[no_mangle]
pub extern "C" fn allocate(size: usize) -> *mut u8 {
    unsafe { alloc(layout(size)) }
}

/// # Safety
/// `at` came from `allocate(size)` and is not used again.
#[no_mangle]
pub unsafe extern "C" fn release(at: *mut u8, size: usize) {
    dealloc(at, layout(size));
}

/// Marks each of `count` outputs with the ways it opens. `keys` holds the incoming viewing key, a scalar below the order of the
/// group, then the outgoing one.
///
/// # Safety
/// `keys` holds 64 bytes, `outputs` `count` outputs, and `out` has room for a byte each.
#[no_mangle]
pub unsafe extern "C" fn find(keys: *const [u8; 64], outputs: *const u8, count: usize, out: *mut u8) {
    find_in(&*keys, slice::from_raw_parts(outputs, count * OUTPUT_BYTES), slice::from_raw_parts_mut(out, count));
}

fn find_in(keys: &[u8; 64], outputs: &[u8], out: &mut [u8]) {
    let (incoming, outgoing) = keys.split_at(32);
    let scalar = Scalar::new(encoding(incoming));
    let mut points = [[0; 4]; TOGETHER];
    let mut shared = [None; TOGETHER];
    for (outputs, out) in outputs.chunks(TOGETHER * OUTPUT_BYTES).zip(out.chunks_mut(TOGETHER)) {
        let outputs = outputs.chunks_exact(OUTPUT_BYTES);
        points.iter_mut().zip(outputs.clone()).for_each(|(point, output)| *point = encoding(seal::published(output)));
        ristretto::times_each(&points[..out.len()], &scalar, &mut shared[..out.len()]);
        for ((output, shared), out) in outputs.zip(&shared).zip(out) {
            let received = shared.is_some_and(|shared| {
                let shared: [u8; 32] = from_fn(|i| shared[i / 8].to_le_bytes()[i % 8]);
                seal::opens_for_recipient(output, &shared)
            });
            let sent = seal::opens_for_sender(output, outgoing);
            *out = if received { RECEIVED } else { 0 } | if sent { SENT } else { 0 };
        }
    }
}

/// Writes for each of `count` rows of the short list the ways it is an account's own. `keys` holds the incoming viewing key as
/// above, then the key of the own marks. False when the rows are malformed.
///
/// # Safety
/// `keys` holds 64 bytes, `rows` `size`, and `out` has room for `count`.
#[no_mangle]
pub unsafe extern "C" fn search(keys: *const [u8; 64], rows: *const u8, size: usize, count: usize, out: *mut u8) -> bool {
    let out = slice::from_raw_parts_mut(out, count);
    rows::search(&*keys, slice::from_raw_parts(rows, size), out).is_some()
}

fn encoding(bytes: &[u8]) -> Encoding {
    from_fn(|i| u64::from_le_bytes(bytes[8 * i..8 * i + 8].try_into().unwrap()))
}

/// What `parents` works with, or null when the constants are no field elements. It is kept for good.
///
/// # Safety
/// `constants` holds the numbers `Hasher` is made of, 32 bytes each.
#[no_mangle]
pub unsafe extern "C" fn hasher(constants: *const [Word; CONSTANTS]) -> *const Hasher {
    Hasher::new(&*constants).map_or(std::ptr::null(), |hasher| Box::into_raw(Box::new(hasher)))
}

/// Writes the `count` parents of twice as many nodes at `level`. False when one of those is no field element.
///
/// # Safety
/// `hasher` came from the function above, `level` is below 32, and the other pointers hold what is said here.
#[no_mangle]
pub unsafe extern "C" fn parents(
    hasher: *const Hasher,
    level: usize,
    nodes: *const Word,
    count: usize,
    out: *mut Word,
) -> bool {
    (*hasher).parents(level, slice::from_raw_parts(nodes, 2 * count), slice::from_raw_parts_mut(out, count))
}
