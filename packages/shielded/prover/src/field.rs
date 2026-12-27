//! Numbers modulo a prime, four at a time.
//!
//! A number is N limbs of 30 bits in Montgomery form with R = 2^(30 N), which leaves room above the prime. So results are not
//! brought below the prime after every step: `mul` takes numbers below 16 p and returns one below 2 p, `add` and `sub` let
//! them grow, and `reduce` brings them back below 2 p. Every limb but the top one stays below 2^30.

use core::array::from_fn;
use core::hint::black_box;
use core::marker::PhantomData;

use ark_bls12_381::{Fq, Fr};
use ark_ff::{BigInt, Field, PrimeField};

use crate::simd::{U32x4, U64x2};

const BITS: usize = 30;
const MASK: u32 = (1 << BITS) - 1;

const fn limbs<const W: usize, const N: usize>(words: &[u64; W]) -> [u32; N] {
    let mut out = [0; N];
    let mut i = 0;
    while i < N {
        let (word, bit) = (i * BITS / 64, i * BITS % 64);
        let mut limb = if word < W { words[word] >> bit } else { 0 };
        if bit > 64 - BITS && word + 1 < W {
            limb |= words[word + 1] << (64 - bit);
        }
        out[i] = limb as u32 & MASK;
        i += 1;
    }
    out
}

/// -1/p modulo 2^30.
const fn negative_inverse(p: u32) -> u32 {
    let mut inverse = 1u32;
    let mut i = 0;
    while i < 5 {
        inverse = inverse.wrapping_mul(2u32.wrapping_sub(p.wrapping_mul(inverse)));
        i += 1;
    }
    inverse.wrapping_neg() & MASK
}

const fn times<const N: usize>(p: &[u32; N], k: u64) -> [u32; N] {
    let mut out = [0; N];
    let (mut carry, mut i) = (0u64, 0);
    while i < N {
        let limb = p[i] as u64 * k + carry;
        out[i] = if i == N - 1 { limb as u32 } else { limb as u32 & MASK };
        carry = limb >> BITS;
        i += 1;
    }
    out
}

const fn quads<const N: usize>(limbs: &[u32; N]) -> [U32x4; N] {
    let mut out = [U32x4::new([0; 4]); N];
    let mut i = 0;
    while i < N {
        out[i] = U32x4::new([limbs[i]; 4]);
        i += 1;
    }
    out
}

const POWERS: usize = 6;

/// 2^k p with 2^30 lent from each limb to the one below, so that nothing goes negative when limbs are taken off it.
const fn lent<const N: usize>(p: &[u32; N]) -> [[u32; N]; POWERS] {
    let mut out = [[0; N]; POWERS];
    let mut k = 0;
    while k < POWERS {
        out[k] = times(p, 1 << k);
        let mut i = 0;
        while i < N {
            if i < N - 1 {
                out[k][i] += 1 << BITS;
            }
            if i > 0 {
                out[k][i] -= 1;
            }
            i += 1;
        }
        k += 1;
    }
    out
}

/// -2^k p, lent the same way; its top limb is negative.
const fn taken<const N: usize>(p: &[u32; N]) -> [[u32; N]; POWERS] {
    let mut out = [[0; N]; POWERS];
    let mut k = 0;
    while k < POWERS {
        let multiple = times(p, 1 << k);
        let mut i = 0;
        while i < N {
            let lent = if i < N - 1 { 1 << BITS } else { 0u32 };
            out[k][i] = lent.wrapping_sub(multiple[i]).wrapping_sub((i > 0) as u32);
            i += 1;
        }
        k += 1;
    }
    out
}

/// The body once for every number. The compiler leaves loops of this size as they are.
macro_rules! unrolled {
    ($i:ident in $($n:literal)* => $body:expr) => { $({ const $i: usize = $n; $body })* };
}

/// Adds up products of limbs column by column, and clears the low limb of each column with a multiple of p. The pairs given for I
/// and K are the limbs whose product belongs to column K.
macro_rules! montgomery {
    ($m:ident, $n:ident, ($i:ident, $k:ident) => $pair:expr) => {{
        let mask = U32x4::splat(MASK);
        let wide_mask = U64x2::splat(MASK as u64);
        // Knowing the prime, the compiler would turn these products into full 64-bit ones, which processors are slow at.
        let p = black_box($m::QUADS);
        let inverse = U32x4::splat($m::NEGATIVE_INVERSE);
        let mut m = [U32x4::splat(0); $n];
        let mut out = m;
        let (mut low, mut high) = (U64x2::splat(0), U64x2::splat(0));
        unrolled!($k in 0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 => if $k < 2 * $n - 1 {
            unrolled!($i in 0 1 2 3 4 5 6 7 8 9 10 11 12 => if $i <= $k && $i < $n && $k - $i < $n {
                if let Some((a, b)) = $pair {
                    low = low.add(a.mul_low(b));
                    high = high.add(a.mul_high(b));
                }
            });
            let (mut low_carry, mut high_carry) = (U64x2::splat(0), U64x2::splat(0));
            let crowded = $m::CROWDED && $k > $n / 2 && $k < $n + $n / 2;
            if crowded {
                (low_carry, high_carry) = (low.shr(BITS as u32), high.shr(BITS as u32));
                (low, high) = (low.and(wide_mask), high.and(wide_mask));
            }
            unrolled!($i in 0 1 2 3 4 5 6 7 8 9 10 11 12 => if $i < $k && $i < $n && $k - $i < $n {
                low = low.add(m[$i].mul_low(p[$k - $i]));
                high = high.add(m[$i].mul_high(p[$k - $i]));
            });
            if $k < $n {
                m[$k] = U64x2::narrow(low, high).mul(inverse).and(mask);
                low = low.add(m[$k].mul_low(p[0]));
                high = high.add(m[$k].mul_high(p[0]));
            } else {
                out[$k - $n] = U64x2::narrow(low, high).and(mask);
            }
            (low, high) = (low.shr(BITS as u32), high.shr(BITS as u32));
            if crowded {
                (low, high) = (low.add(low_carry), high.add(high_carry));
            }
        });
        out[$n - 1] = U64x2::narrow(low, high);
        Self(out, PhantomData)
    }};
}

pub trait Modulus<const N: usize>: Copy {
    const P: [u32; N];
    /// P with each limb in all four lanes.
    const QUADS: &'static [U32x4; N];
    /// Whether the columns of a product can outgrow 64 bits, so that their carry has to leave halfway.
    const CROWDED: bool;
    const NEGATIVE_INVERSE: u32 = negative_inverse(Self::P[0]);
    const LENT: [[u32; N]; POWERS] = lent(&Self::P);
    const TAKEN: [[u32; N]; POWERS] = taken(&Self::P);
}

#[derive(Clone, Copy)]
pub struct Base;
#[derive(Clone, Copy)]
pub struct Scalar;

static BASE: [U32x4; 13] = quads(&Base::P);
static SCALAR: [U32x4; 9] = quads(&Scalar::P);

impl Modulus<13> for Base {
    const P: [u32; 13] = limbs(&Fq::MODULUS.0);
    const QUADS: &'static [U32x4; 13] = &BASE;
    const CROWDED: bool = true;
}
impl Modulus<9> for Scalar {
    const P: [u32; 9] = limbs(&Fr::MODULUS.0);
    const QUADS: &'static [U32x4; 9] = &SCALAR;
    const CROWDED: bool = false;
}

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct Quad<M, const N: usize>([U32x4; N], PhantomData<M>);
/// Coordinates of points in G1.
pub type Fp4 = Quad<Base, 13>;
/// Scalars.
pub type Fr4 = Quad<Scalar, 9>;

impl<M: Modulus<N>, const N: usize> Quad<M, N> {
    #[inline(always)]
    pub fn from_limbs(limb: impl FnMut(usize) -> U32x4) -> Self {
        Self(from_fn(limb), PhantomData)
    }

    /// The same number in every lane, given by its limbs.
    #[inline(always)]
    pub fn splat(limbs: &[u32; N]) -> Self {
        Self::from_limbs(|i| U32x4::splat(limbs[i]))
    }

    #[inline(always)]
    pub fn zero() -> Self {
        Self::splat(&[0; N])
    }

    #[inline(always)]
    pub fn limb(&self, i: usize) -> U32x4 {
        self.0[i]
    }

    #[inline(always)]
    fn carried(mut limb: impl FnMut(usize) -> U32x4) -> Self {
        let mut carry = U32x4::splat(0);
        Self::from_limbs(|i| {
            let sum = limb(i).add(carry);
            carry = sum.shr(BITS as u32);
            if i == N - 1 {
                sum
            } else {
                sum.and(U32x4::splat(MASK))
            }
        })
    }

    #[inline(always)]
    pub fn add(self, o: Self) -> Self {
        Self::carried(|i| self.0[i].add(o.0[i]))
    }

    /// self - o + bound p, for `o` up to `bound` p. The bound is a power of two.
    #[inline(always)]
    pub fn sub(self, o: Self, bound: u32) -> Self {
        let multiple = &M::LENT[bound.trailing_zeros() as usize];
        Self::carried(|i| self.0[i].add(U32x4::splat(multiple[i])).sub(o.0[i]))
    }

    /// Takes off 2^k p where the number is not below it.
    #[inline(always)]
    fn less(self, k: usize) -> Self {
        let less = Self::carried(|i| self.0[i].add(U32x4::splat(M::TAKEN[k][i])));
        let negative = U32x4::splat(0).sub(less.0[N - 1].shr(31));
        self.select(less, negative)
    }

    /// From below `bound` p to below 2 p. The bound is a power of two, 64 at most.
    #[inline(always)]
    pub fn reduce(self, bound: u32) -> Self {
        let mut out = self;
        for k in (1..bound.trailing_zeros() as usize).rev() {
            out = out.less(k);
        }
        out
    }

    /// From below 2 p to the one number below p.
    #[inline(always)]
    pub fn canonical(self) -> Self {
        self.less(0)
    }

    #[inline(always)]
    pub fn select(self, o: Self, mask: U32x4) -> Self {
        Self::from_limbs(|i| self.0[i].select(o.0[i], mask))
    }

    /// All ones in the lanes that are zero. For numbers below 2 p.
    #[inline(always)]
    pub fn is_zero(self) -> U32x4 {
        let number = self.canonical();
        let any = number.0.iter().fold(U32x4::splat(0), |any, limb| any.or(*limb));
        any.eq(U32x4::splat(0))
    }

    /// The product divided by R. A thousand instructions, so it is worth a call.
    #[inline(never)]
    pub fn mul(self, o: Self) -> Self {
        let (a, b) = (&self.0, &o.0);
        montgomery!(M, N, (I, K) => Some((a[I], b[K - I])))
    }

    /// As `mul`, with each product of two different limbs counted twice.
    #[inline(never)]
    #[allow(clippy::absurd_extreme_comparisons)]
    pub fn sqr(self) -> Self {
        let a = &self.0;
        let twice: [U32x4; N] = from_fn(|i| a[i].add(a[i]));
        montgomery!(M, N, (I, K) => if 2 * I < K {
            Some((twice[I], a[K - I]))
        } else if 2 * I == K {
            Some((a[I], a[I]))
        } else {
            None
        })
    }

    /// From plain 32-bit words, four numbers side by side.
    #[inline(always)]
    pub fn from_words(words: &[U32x4]) -> Self {
        Self::from_limbs(|i| {
            let (word, bit) = (i * BITS / 32, (i * BITS % 32) as u32);
            let Some(low) = words.get(word) else { return U32x4::splat(0) };
            let limb = low.shr(bit);
            match words.get(word + 1) {
                Some(next) if bit > 2 => limb.or(next.shl(32 - bit)),
                _ => limb,
            }
            .and(U32x4::splat(MASK))
        })
    }

    /// Word `i` of a canonical number.
    #[inline(always)]
    pub fn word(&self, i: usize) -> U32x4 {
        let (limb, bit) = (i * 32 / BITS, (i * 32 % BITS) as u32);
        let mut word = self.0[limb].shr(bit);
        for (next, shift) in [(limb + 1, 30 - bit), (limb + 2, 60 - bit)] {
            if next < N && shift < 32 {
                word = word.or(self.0[next].shl(shift));
            }
        }
        word
    }
}

/// 2^k modulo the prime, as limbs.
fn power_of_two<F, const W: usize, const N: usize>(k: u64) -> [u32; N]
where
    F: PrimeField<BigInt = BigInt<W>>,
{
    limbs(&F::from(2u64).pow([k]).into_bigint().0)
}

/// Constants that carry numbers in and out, computed once per job.
#[derive(Clone, Copy)]
pub struct Border<M, const N: usize> {
    /// Times this, arkworks' and snarkjs' Montgomery form becomes ours.
    pub from_ark: Quad<M, N>,
    /// Times this, ours becomes theirs.
    pub to_ark: Quad<M, N>,
}

impl Border<Base, 13> {
    pub fn new() -> Self {
        Self {
            from_ark: Quad::splat(&power_of_two::<Fq, 6, 13>(2 * 390 - 384)),
            to_ark: Quad::splat(&power_of_two::<Fq, 6, 13>(384)),
        }
    }
}

impl Border<Scalar, 9> {
    pub fn new() -> Self {
        Self {
            from_ark: Quad::splat(&power_of_two::<Fr, 4, 9>(2 * 270 - 256)),
            to_ark: Quad::splat(&power_of_two::<Fr, 4, 9>(256)),
        }
    }
}

impl Fp4 {
    pub fn to_ark(self, border: &Border<Base, 13>) -> [Fq; 4] {
        let number = self.mul(border.to_ark).canonical();
        let words: [[u32; 4]; 12] = from_fn(|i| number.word(i).lanes());
        from_fn(|lane| {
            Fq::new_unchecked(BigInt(from_fn(|i| words[2 * i][lane] as u64 | (words[2 * i + 1][lane] as u64) << 32)))
        })
    }

    pub fn from_ark(numbers: [Fq; 4], border: &Border<Base, 13>) -> Self {
        let words: [U32x4; 12] = from_fn(|i| U32x4::new(from_fn(|lane| (numbers[lane].0 .0[i / 2] >> (32 * (i % 2))) as u32)));
        Self::from_words(&words).mul(border.from_ark)
    }

    /// The four inverses, for the price of one, or None when a lane is zero.
    fn invert(self, border: &Border<Base, 13>) -> Option<Self> {
        let [a, b, c, d] = self.to_ark(border);
        let (ab, cd) = (a * b, c * d);
        let inverse = (ab * cd).inverse()?;
        let (for_ab, for_cd) = (inverse * cd, inverse * ab);
        Some(Self::from_ark([for_ab * b, for_ab * a, for_cd * d, for_cd * c], border))
    }
}

impl Fr4 {
    pub fn from_ark(numbers: [Fr; 4], border: &Border<Scalar, 9>) -> Self {
        let words: [U32x4; 8] = from_fn(|i| U32x4::new(from_fn(|lane| (numbers[lane].0 .0[i / 2] >> (32 * (i % 2))) as u32)));
        Self::from_words(&words).mul(border.from_ark)
    }
}

/// a + b u with u^2 = -1: coordinates of points in G2.
#[derive(Clone, Copy)]
pub struct Fp2x4 {
    pub a: Fp4,
    pub b: Fp4,
}

/// What the curve formulas need of a coordinate. `mul` and `sqr` take numbers below 8 p and return them below 2 p.
pub trait Coordinate: Copy {
    /// Limbs of one number.
    const LIMBS: usize;
    fn from_limbs(limb: impl FnMut(usize) -> U32x4) -> Self;
    fn limb(&self, i: usize) -> U32x4;
    fn mul(self, o: Self) -> Self;
    fn sqr(self) -> Self;
    fn add(self, o: Self) -> Self;
    fn sub(self, o: Self, bound: u32) -> Self;
    fn reduce(self, bound: u32) -> Self;
    fn select(self, o: Self, mask: U32x4) -> Self;
    fn is_zero(self) -> U32x4;
    fn invert(self, border: &Border<Base, 13>) -> Option<Self>;
    /// Times three times the constant of the curve equation, from below 2 p to below 2 p.
    fn times_3b(self) -> Self;
}

impl Coordinate for Fp4 {
    const LIMBS: usize = 13;

    #[inline(always)]
    fn from_limbs(limb: impl FnMut(usize) -> U32x4) -> Self {
        Quad::from_limbs(limb)
    }
    #[inline(always)]
    fn limb(&self, i: usize) -> U32x4 {
        self.0[i]
    }
    #[inline(always)]
    fn mul(self, o: Self) -> Self {
        Quad::mul(self, o)
    }
    #[inline(always)]
    fn sqr(self) -> Self {
        Quad::sqr(self)
    }
    #[inline(always)]
    fn add(self, o: Self) -> Self {
        Quad::add(self, o)
    }
    #[inline(always)]
    fn sub(self, o: Self, bound: u32) -> Self {
        Quad::sub(self, o, bound)
    }
    #[inline(always)]
    fn reduce(self, bound: u32) -> Self {
        Quad::reduce(self, bound)
    }
    #[inline(always)]
    fn select(self, o: Self, mask: U32x4) -> Self {
        Quad::select(self, o, mask)
    }
    #[inline(always)]
    fn is_zero(self) -> U32x4 {
        Quad::is_zero(self)
    }
    fn invert(self, border: &Border<Base, 13>) -> Option<Self> {
        Fp4::invert(self, border)
    }
    /// 12, as y^2 = x^3 + 4.
    #[inline(always)]
    fn times_3b(self) -> Self {
        let three = Self::carried(|i| self.0[i].add(self.0[i]).add(self.0[i]));
        Self::carried(|i| three.0[i].shl(2)).reduce(32)
    }
}

impl Coordinate for Fp2x4 {
    const LIMBS: usize = 26;

    #[inline(always)]
    fn from_limbs(mut limb: impl FnMut(usize) -> U32x4) -> Self {
        let a = Quad::from_limbs(&mut limb);
        Self { a, b: Quad::from_limbs(|i| limb(i + 13)) }
    }
    #[inline(always)]
    fn limb(&self, i: usize) -> U32x4 {
        if i < 13 {
            self.a.0[i]
        } else {
            self.b.0[i - 13]
        }
    }
    #[inline(never)]
    fn mul(self, o: Self) -> Self {
        let (aa, bb) = (self.a.mul(o.a), self.b.mul(o.b));
        let cross = self.a.add(self.b).mul(o.a.add(o.b));
        Self { a: aa.sub(bb, 2).reduce(4), b: cross.sub(aa.add(bb), 4).reduce(8) }
    }
    #[inline(never)]
    fn sqr(self) -> Self {
        let product = self.a.mul(self.b);
        Self { a: self.a.add(self.b).mul(self.a.sub(self.b, 8)), b: product.add(product).reduce(4) }
    }
    #[inline(always)]
    fn add(self, o: Self) -> Self {
        Self { a: self.a.add(o.a), b: self.b.add(o.b) }
    }
    #[inline(always)]
    fn sub(self, o: Self, bound: u32) -> Self {
        Self { a: self.a.sub(o.a, bound), b: self.b.sub(o.b, bound) }
    }
    #[inline(always)]
    fn reduce(self, bound: u32) -> Self {
        Self { a: self.a.reduce(bound), b: self.b.reduce(bound) }
    }
    #[inline(always)]
    fn select(self, o: Self, mask: U32x4) -> Self {
        Self { a: self.a.select(o.a, mask), b: self.b.select(o.b, mask) }
    }
    #[inline(always)]
    fn is_zero(self) -> U32x4 {
        self.a.is_zero().and(self.b.is_zero())
    }
    fn invert(self, border: &Border<Base, 13>) -> Option<Self> {
        let norm = self.a.sqr().add(self.b.sqr()).invert(border)?;
        Some(Self { a: self.a.mul(norm), b: Quad::zero().sub(self.b, 2).mul(norm) })
    }
    /// 12 (1 + u), as y^2 = x^3 + 4 (1 + u).
    #[inline(always)]
    fn times_3b(self) -> Self {
        let turned = Self { a: self.a.sub(self.b, 2), b: self.a.add(self.b) }.reduce(4);
        Self { a: turned.a.times_3b(), b: turned.b.times_3b() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ark_ff::AdditiveGroup;

    fn numbers() -> Vec<Fq> {
        let mut x = Fq::from(7u64);
        let mut out = vec![Fq::ZERO, Fq::ONE, -Fq::ONE, Fq::from(2u64)];
        out.extend((0..396).map(|_| {
            x = x.square() + Fq::ONE;
            x
        }));
        out
    }

    fn quads() -> Vec<([Fq; 4], Fp4)> {
        let border = Border::<Base, 13>::new();
        numbers().chunks_exact(4).map(|c| c.try_into().unwrap()).map(|c| (c, Fp4::from_ark(c, &border))).collect()
    }

    #[test]
    fn arithmetic_agrees_with_arkworks() {
        let border = Border::<Base, 13>::new();
        let quads = quads();
        for (i, &(a, qa)) in quads.iter().enumerate() {
            let (b, qb) = quads[(i * 7 + 3) % quads.len()];
            assert_eq!(qa.to_ark(&border), a);
            assert_eq!(qa.mul(qb).to_ark(&border), from_fn(|l| a[l] * b[l]));
            assert_eq!(qa.sqr().to_ark(&border), from_fn(|l| a[l] * a[l]));
            assert_eq!(qa.add(qb).to_ark(&border), from_fn(|l| a[l] + b[l]));
            assert_eq!(qa.sub(qb, 2).to_ark(&border), from_fn(|l| a[l] - b[l]));
            assert_eq!(qa.times_3b().to_ark(&border), a.map(|a| a * Fq::from(12u64)));
            let inverse = qa.invert(&border).map(|q| q.to_ark(&border));
            assert_eq!(inverse, (!a.contains(&Fq::ZERO)).then(|| a.map(|a| a.inverse().unwrap())));
        }
    }

    #[test]
    fn the_largest_numbers_allowed_do_not_overflow() {
        let border = Border::<Base, 13>::new();
        let sixteen = times(&<Base as Modulus<13>>::P, 16);
        // 16 p - 1 as it is, and with every limb below the top one full.
        let mut full = [MASK; 13];
        full[12] = sixteen[12] - 1;
        for limbs in [sixteen, full] {
            let big = Fp4::splat(&limbs);
            let small = big.reduce(32);
            assert_eq!(big.mul(big).to_ark(&border), small.mul(small).to_ark(&border));
            assert_eq!(big.sqr().to_ark(&border), small.mul(small).to_ark(&border));
            assert!(big.mul(big).0[12].lanes().iter().all(|&top| top <= 2 * <Base as Modulus<13>>::P[12] + 1));
        }
        let full = Fr4::splat(&{
            let mut limbs = [MASK; 9];
            limbs[8] = 1 << 22;
            limbs
        });
        full.mul(full);
        full.sqr();
    }

    #[test]
    fn reducing_keeps_the_number_and_its_bound() {
        let border = Border::<Base, 13>::new();
        for (a, qa) in quads() {
            let mut grown = qa.canonical();
            for bound in [2, 4, 8, 16, 32] {
                grown = grown.add(grown);
                let small = grown.reduce(bound);
                assert_eq!(small.to_ark(&border), grown.to_ark(&border));
                assert!(small.0[12].lanes().iter().all(|&top| top <= 2 * <Base as Modulus<13>>::P[12] + 1), "{a:?}");
            }
        }
    }
}
