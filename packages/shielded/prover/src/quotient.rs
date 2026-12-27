//! The scalars of the H points: how far the three sides of all constraints are from A(x) B(x) = C(x), on a shifted domain.

use core::array::from_fn;

use ark_bls12_381::Fr;
use ark_ff::{BigInt, BigInteger, FftField, Field, PrimeField};

use crate::field::{Border, Fr4, Scalar};
use crate::simd::U32x4;

/// matrix, constraint and signal, then the value: 32-bit words of a coefficient in the proving key.
pub const COEFFICIENT_WORDS: usize = 11;

/// snarkjs, whose key this is, takes the 2^s-th root of unity as nqr^t, with nqr the smallest quadratic non-residue (5 on this
/// field). arkworks uses 7, its generator, and the H points are ordered by the former.
fn root(log_size: u32) -> Fr {
    let mut t = Fr::MODULUS;
    t.sub_with_borrow(&BigInt::from(1u64));
    t >>= Fr::TWO_ADICITY;
    let mut root = Fr::from(5u64).pow(t);
    for _ in log_size..Fr::TWO_ADICITY {
        root.square_in_place();
    }
    root
}

/// Values in their natural order, or in the order of their reversed index; value i is lane i % 4 of entry i / 4.
type Values = Vec<Fr4>;

/// `first` times base^reversed(i), for i below the size.
fn powers(first: Fr, base: Fr, log_size: u32, border: &Border<Scalar, 9>) -> Values {
    // The bit at place k of i stands for base^(size / 2^(k + 1)).
    let steps: Vec<Fr> = (0..log_size).map(|k| base.pow([1u64 << (log_size - 1 - k)])).collect();
    let step = |k: usize| steps.get(k).copied().unwrap_or(Fr::ONE);
    let start = [first, first * step(0), first * step(1), first * step(0) * step(1)];
    let mut out = Vec::with_capacity((1 << log_size) / 4);
    out.push(Fr4::from_ark(start, border));
    for step in &steps[2..] {
        let step = Fr4::from_ark([*step; 4], border);
        for i in 0..out.len() {
            out.push(out[i].mul(step));
        }
    }
    out
}

/// The factors of one transform: `blocks[b]` for block b of any layer, and the same by parity of b for the layer of single values.
struct Turns {
    blocks: Values,
    even: Values,
    odd: Values,
}

impl Turns {
    fn new(root: Fr, log_size: u32, border: &Border<Scalar, 9>) -> Self {
        let blocks = powers(Fr::ONE, root, log_size - 1, border);
        let every_other = |first: usize| {
            let pick = |pair: &[Fr4]| {
                Fr4::from_limbs(|limb| {
                    let (a, b) = (pair[0].limb(limb).lanes(), pair[1].limb(limb).lanes());
                    U32x4::new([a[first], a[first + 2], b[first], b[first + 2]])
                })
            };
            blocks.chunks_exact(2).map(pick).collect()
        };
        Self { even: every_other(0), odd: every_other(1), blocks }
    }

    #[inline(always)]
    fn block(&self, b: usize) -> Fr4 {
        let quad = &self.blocks[b / 4];
        Fr4::from_limbs(|limb| U32x4::splat(quad.limb(limb).lanes()[b % 4]))
    }
}

#[inline(always)]
fn transposed(v: [Fr4; 4]) -> [Fr4; 4] {
    let limbs: [[U32x4; 4]; 9] = from_fn(|limb| U32x4::transpose(from_fn(|i| v[i].limb(limb))));
    from_fn(|i| Fr4::from_limbs(|limb| limbs[limb][i]))
}

/// From coefficients in natural order to values at the powers of the root, in reversed order. Each layer adds 2 r to the bound,
/// which leaves plenty of room after 32 of them.
fn to_reversed(values: &mut [Fr4], turns: &Turns) {
    let butterfly = |a: Fr4, b: Fr4, turn: Fr4| {
        let turned = b.mul(turn);
        (a.add(turned), a.sub(turned, 2))
    };
    let mut half = values.len() / 2;
    while half > 0 {
        for (b, block) in values.chunks_exact_mut(2 * half).enumerate() {
            let turn = turns.block(b);
            let (low, high) = block.split_at_mut(half);
            for (a, b) in low.iter_mut().zip(high) {
                (*a, *b) = butterfly(*a, *b, turn);
            }
        }
        half /= 2;
    }
    for (i, four) in values.chunks_exact_mut(4).enumerate() {
        let [a, b, c, d] = transposed([four[0], four[1], four[2], four[3]]);
        let ((a, c), (b, d)) = (butterfly(a, c, turns.blocks[i]), butterfly(b, d, turns.blocks[i]));
        let ((a, b), (c, d)) = (butterfly(a, b, turns.even[i]), butterfly(c, d, turns.odd[i]));
        four.copy_from_slice(&transposed([a, b, c, d]));
    }
}

/// From coefficients in reversed order to values at the powers of the root, in natural order.
fn from_reversed(values: &mut [Fr4], turns: &Turns) {
    let butterfly = |a: Fr4, b: Fr4, turn: Fr4| (a.add(b).reduce(4), a.sub(b, 2).mul(turn));
    for (i, four) in values.chunks_exact_mut(4).enumerate() {
        let [a, b, c, d] = transposed([four[0], four[1], four[2], four[3]]);
        let ((a, b), (c, d)) = (butterfly(a, b, turns.even[i]), butterfly(c, d, turns.odd[i]));
        let ((a, c), (b, d)) = (butterfly(a, c, turns.blocks[i]), butterfly(b, d, turns.blocks[i]));
        four.copy_from_slice(&transposed([a, b, c, d]));
    }
    let mut half = 1;
    while half < values.len() {
        for (b, block) in values.chunks_exact_mut(2 * half).enumerate() {
            let turn = turns.block(b);
            let (low, high) = block.split_at_mut(half);
            for (a, b) in low.iter_mut().zip(high) {
                (*a, *b) = butterfly(*a, *b, turn);
            }
        }
        half *= 2;
    }
}

/// Sums of products, one per constraint, for the matrices A and B.
///
/// # Safety
/// As `quotient`.
unsafe fn rows(coefficients: *const u32, count: usize, witness: *const u32, size: usize) -> [Values; 2] {
    let mut rows = [vec![Fr4::zero(); size / 4], vec![Fr4::zero(); size / 4]];
    let mut current = (0, 0);
    let mut sum = [0u64; 9];
    let mut keep = |(matrix, row): (usize, usize), sum: &mut [u64; 9]| {
        let values = &mut rows[matrix][row / 4];
        let mut lanes: [[u32; 4]; 9] = from_fn(|limb| values.limb(limb).lanes());
        let mut carry = 0;
        for (limb, lanes) in lanes.iter_mut().enumerate() {
            let number = lanes[row % 4] as u64 + sum[limb] + carry;
            lanes[row % 4] = if limb == 8 { number as u32 } else { number as u32 & ((1 << 30) - 1) };
            carry = number >> 30;
        }
        // 16,000 products in one row, which the circuit is far from.
        assert!(lanes[8][row % 4] < 1 << 30 && carry < 4);
        *values = Fr4::from_limbs(|limb| U32x4::new(lanes[limb]));
        *sum = [0; 9];
    };
    for first in (0..count).step_by(4) {
        let own = (count - first).min(4);
        let at: [*const u32; 4] = from_fn(|lane| coefficients.add((first + lane.min(own - 1)) * COEFFICIENT_WORDS));
        let head = |i: usize| at.map(|p| p.add(i).read_unaligned() as usize);
        let (matrix, row, signal) = (head(0), head(1), head(2));
        let words = |at: [*const u32; 4]| {
            let [low, high] = [0, 4].map(|w| U32x4::transpose(at.map(|p| U32x4::read(p.add(w)))));
            Fr4::from_words(&[low, high].concat())
        };
        let products = words(at.map(|p| p.add(3))).mul(words(signal.map(|s| witness.add(8 * s))));
        let limbs: [[u32; 4]; 9] = from_fn(|limb| products.limb(limb).lanes());
        for lane in 0..own {
            if (matrix[lane], row[lane]) != current {
                keep(current, &mut sum);
                current = (matrix[lane], row[lane]);
            }
            for (sum, limb) in sum.iter_mut().zip(&limbs) {
                *sum += limb[lane] as u64;
            }
        }
    }
    keep(current, &mut sum);
    rows
}

/// Writes `size` plain scalars to `out`.
///
/// # Safety
/// `coefficients` holds `count` of them, whose constraints are below `size` and whose signals `witness` has a plain value for.
/// `out` has room for the scalars.
pub unsafe fn quotient(coefficients: *const u32, count: usize, witness: *const u32, size: usize, out: *mut u32) {
    assert!(size.is_power_of_two() && size >= 16);
    let log_size = size.trailing_zeros();
    let border = Border::<Scalar, 9>::new();
    let [mut a, mut b] = rows(coefficients, count, witness, size);
    // A coefficient comes with 2^512 in it and lost 2^270 in its product.
    let form = Fr4::from_ark([Fr::from(2u64).pow([28]); 4], &border);
    a.iter_mut().chain(&mut b).for_each(|value| *value = value.mul(form));
    let mut c: Values = a.iter().zip(&b).map(|(a, b)| a.mul(*b)).collect();

    let turn = root(log_size);
    let back = Turns::new(turn.inverse().unwrap(), log_size, &border);
    let forth = Turns::new(turn, log_size, &border);
    let shift = powers(Fr::from(size as u64).inverse().unwrap(), root(log_size + 1), log_size, &border);
    for values in [&mut a, &mut b, &mut c] {
        to_reversed(values, &back);
        values.iter_mut().zip(&shift).for_each(|(value, shift)| *value = value.mul(*shift));
        from_reversed(values, &forth);
    }

    let one = Fr4::from_limbs(|limb| U32x4::splat((limb == 0) as u32));
    for (i, ((a, b), c)) in a.iter().zip(&b).zip(&c).enumerate() {
        let scalars = a.mul(*b).sub(*c, 2).mul(one).canonical();
        for half in 0..2 {
            let rows = U32x4::transpose(from_fn(|w| scalars.word(4 * half + w)));
            for (lane, row) in rows.into_iter().enumerate() {
                row.write(out.add(8 * (4 * i + lane) + 4 * half));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ark_ff::AdditiveGroup;

    fn words(number: BigInt<4>) -> [u32; 8] {
        from_fn(|i| (number.0[i / 2] >> (32 * (i % 2))) as u32)
    }

    /// The same by its definition: interpolate, then evaluate at the odd powers of the root of twice the size.
    fn expected(rows: &[Vec<Fr>; 2], size: usize) -> Vec<Fr> {
        let c: Vec<Fr> = rows[0].iter().zip(&rows[1]).map(|(a, b)| *a * b).collect();
        let (turn, shift) = (root(size.trailing_zeros()), root(size.trailing_zeros() + 1));
        let shifted = |values: &[Fr]| -> Vec<Fr> {
            let back = turn.inverse().unwrap();
            let sum = |values: &[Fr], by: Fr| -> Fr { values.iter().rev().fold(Fr::ZERO, |sum, value| sum * by + value) };
            let scale = Fr::from(size as u64).inverse().unwrap();
            let coefficients: Vec<Fr> = (0..size).map(|i| sum(values, back.pow([i as u64])) * scale).collect();
            (0..size).map(|i| sum(&coefficients, shift * turn.pow([i as u64]))).collect()
        };
        let [a, b, c] = [&rows[0], &rows[1], &c].map(|values| shifted(values));
        (0..size).map(|i| a[i] * b[i] - c[i]).collect()
    }

    #[test]
    fn agrees_with_the_definition() {
        for (size, count) in [(16, 1), (16, 40), (64, 401), (256, 3000)] {
            let mut x = Fr::from(3u64);
            let mut next = || {
                x = x.square() + Fr::from(size as u64);
                x
            };
            let witness: Vec<Fr> = (0..50).map(|i| if i == 1 { -Fr::ONE } else { next() }).collect();
            let mut rows = [vec![Fr::ZERO; size], vec![Fr::ZERO; size]];
            let mut coefficients = Vec::new();
            for i in 0..count {
                let (matrix, row, signal) = (i % 5 % 2, i * i / 7 % size, i * 13 % 50);
                let value = if i % 9 == 0 { -Fr::ONE } else { next() };
                rows[matrix][row] += value * witness[signal];
                coefficients.extend([matrix, row, signal].map(|n| n as u32));
                // In arkworks' form twice.
                coefficients.extend(words((value * Fr::from(2u64).pow([256])).0));
            }
            let plain: Vec<u32> = witness.iter().flat_map(|w| words(w.into_bigint())).collect();
            let mut out = vec![0u32; 8 * size];
            unsafe { quotient(coefficients.as_ptr(), count, plain.as_ptr(), size, out.as_mut_ptr()) };
            let expected: Vec<u32> = expected(&rows, size).iter().flat_map(|h| words(h.into_bigint())).collect();
            assert_eq!(out, expected, "size {size}");
        }
    }
}
