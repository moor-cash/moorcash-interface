//! The heavy arithmetic of a Groth16 proof on BLS12-381, for WebAssembly with vector instructions.
//!
//! JavaScript owns the plan (../src/groth16.ts): it cuts the work in jobs for several workers and adds up what they return.
//! Everything crosses the border as bytes: points as the proving key stores them (little-endian Montgomery numbers with
//! R = 2^384, all zeros for the point at infinity), scalars as plain little-endian numbers of 32 bytes. The key is pinned by its
//! SHA-256 before it gets here, so its points are not checked again for being on the curve.

mod field;
mod msm;
mod quotient;
mod simd;

use std::alloc::{alloc, dealloc, Layout};
use std::array::from_fn;
use std::slice;

use ark_bls12_381::{Bls12_381, Fq, Fq2, Fr, G1Affine, G1Projective, G2Affine, G2Projective};
use ark_ec::pairing::Pairing;
use ark_ec::{AffineRepr, CurveGroup};
use ark_ff::{BigInt, PrimeField, Zero};

/// Numbers of 64 bits in a scalar, a coordinate and a point.
const FR: usize = 4;
const FQ: usize = 6;
const G1: usize = 2 * FQ;
const G2: usize = 4 * FQ;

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

fn fq(limbs: &[u64]) -> Fq {
    Fq::new_unchecked(BigInt(from_fn(|i| limbs[i])))
}

fn fq2(limbs: &[u64]) -> Fq2 {
    Fq2::new(fq(limbs), fq(&limbs[FQ..]))
}

fn g1(limbs: &[u64]) -> G1Affine {
    match (fq(limbs), fq(&limbs[FQ..])) {
        (x, y) if x.is_zero() && y.is_zero() => G1Affine::zero(),
        (x, y) => G1Affine::new_unchecked(x, y),
    }
}

fn g2(limbs: &[u64]) -> G2Affine {
    match (fq2(limbs), fq2(&limbs[2 * FQ..])) {
        (x, y) if x.is_zero() && y.is_zero() => G2Affine::zero(),
        (x, y) => G2Affine::new_unchecked(x, y),
    }
}

fn fr(limbs: &[u64]) -> Fr {
    Fr::new(BigInt(from_fn(|i| limbs[i])))
}

fn put<'a>(numbers: impl IntoIterator<Item = &'a [u64]>, out: &mut [u64]) {
    let limbs = numbers.into_iter().flatten();
    out.iter_mut().zip(limbs).for_each(|(out, limb)| *out = *limb);
}

/// The sum of `count` points, each times its scalar.
///
/// # Safety
/// `points` and `scalars` hold `count` each, and `out` has room for a point.
#[no_mangle]
pub unsafe extern "C" fn sum_g1(points: *const u32, scalars: *const [u64; FR], count: usize, out: *mut u64) {
    let sum = msm::sum::<msm::G1>(points, scalars, count).into_affine();
    let (x, y) = sum.xy().unwrap_or_default();
    put([&x.0 .0[..], &y.0 .0], slice::from_raw_parts_mut(out, G1));
}

/// # Safety
/// As `sum_g1`.
#[no_mangle]
pub unsafe extern "C" fn sum_g2(points: *const u32, scalars: *const [u64; FR], count: usize, out: *mut u64) {
    let sum = msm::sum::<msm::G2>(points, scalars, count).into_affine();
    let (x, y) = sum.xy().unwrap_or_default();
    put([&x.c0.0 .0[..], &x.c1.0 .0, &y.c0.0 .0, &y.c1.0 .0], slice::from_raw_parts_mut(out, G2));
}

/// The scalars of the H points, `size` of them.
///
/// # Safety
/// `coefficients` holds `count` of them as the key stores them, for constraints below `size` and signals that `witness` has a
/// value for. `out` has room for the scalars.
#[no_mangle]
pub unsafe extern "C" fn quotient(coefficients: *const u32, count: usize, witness: *const u32, size: usize, out: *mut u32) {
    quotient::quotient(coefficients, count, witness, size, out);
}

/// Two scalars out of 128 random bytes, enough of them for the scalars to be even. They hide the witness in the proof.
///
/// # Safety
/// `random` holds the bytes and `out` has room for the scalars.
#[no_mangle]
pub unsafe extern "C" fn blinding(random: *const u8, out: *mut u64) {
    let random = slice::from_raw_parts(random, 128);
    let [r, s] = [&random[..64], &random[64..]].map(|bytes| Fr::from_le_bytes_mod_order(bytes).into_bigint());
    put([&r.0[..], &s.0], slice::from_raw_parts_mut(out, 2 * FR));
}

/// Multiplies `count` scalars by `by`, in place.
///
/// # Safety
/// The pointers hold what is said above.
#[no_mangle]
pub unsafe extern "C" fn scale(scalars: *mut [u64; FR], count: usize, by: *const [u64; FR]) {
    let by = fr(&*by);
    for scalar in slice::from_raw_parts_mut(scalars, count) {
        *scalar = (fr(scalar) * by).into_bigint().0;
    }
}

/// Puts the proof together from sums over parts of the key: `parts[0]` sums of A points, `parts[1]` of B points in G2, and
/// `parts[2]` of C points, H points and, times r, B points in G1. `key` holds the points alpha1, beta1, beta2, gamma2, delta1 and delta2, and after them one point for each
/// of the `count` values in `public`, the first of which is 1. `blinding` holds the scalars r and s.
/// The proof leaves as plain numbers: a, b and c, each x before y. Returns whether it holds, as a verifier would find.
///
/// # Safety
/// The pointers hold what is said above, and `out` has room for two points of G1 and one of G2.
#[no_mangle]
pub unsafe extern "C" fn finish(
    sums: *const u64,
    parts: *const [u32; 3],
    key: *const u64,
    public: *const [u64; FR],
    count: usize,
    blinding: *const u64,
    out: *mut u64,
) -> bool {
    let [in_a, in_b, in_c] = (*parts).map(|count| count as usize);
    let sums = slice::from_raw_parts(sums, (in_a + in_c) * G1 + in_b * G2);
    let (sums_a, sums) = sums.split_at(in_a * G1);
    let (sums_b, sums_c) = sums.split_at(in_b * G2);
    let add_g1 = |sums: &[u64]| sums.chunks_exact(G1).map(g1).sum::<G1Projective>();
    let key = slice::from_raw_parts(key, (3 + count) * G1 + 3 * G2);
    let public = slice::from_raw_parts(public, count);
    let blinding = slice::from_raw_parts(blinding, 2 * FR);
    let (r, s) = (fr(blinding), fr(&blinding[FR..]));
    let (alpha1, beta1, key) = (g1(key), g1(&key[G1..]), &key[2 * G1..]);
    let (beta2, gamma2, key) = (g2(key), g2(&key[G2..]), &key[2 * G2..]);
    let (delta1, delta2, inputs) = (g1(key), g2(&key[G1..]), &key[G1 + G2..]);

    let a: G1Projective = delta1 * r + alpha1 + add_g1(sums_a);
    let b: G2Projective = delta2 * s + beta2 + sums_b.chunks_exact(G2).map(g2).sum::<G2Projective>();
    // The products of r and s with delta1 in s a and in r b cancel out against the one that is taken off.
    let c: G1Projective = a * s + beta1 * r + add_g1(sums_c);
    let input: G1Projective = inputs.chunks_exact(G1).zip(public).map(|(point, by)| g1(point) * fr(by)).sum();

    let (a, b, c) = (a.into_affine(), b.into_affine(), c.into_affine());
    let plain = [a.x, a.y, b.x.c0, b.x.c1, b.y.c0, b.y.c1, c.x, c.y].map(|number| number.into_bigint());
    put(plain.iter().map(|number| &number.0[..]), slice::from_raw_parts_mut(out, 2 * G1 + G2));
    Bls12_381::multi_pairing([-a, alpha1, input.into_affine(), c], [b, beta2, gamma2, delta2]).is_zero()
}
