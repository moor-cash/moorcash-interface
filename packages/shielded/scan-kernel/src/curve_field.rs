//! Numbers modulo 2^255 - 19, four at a time.
//!
//! A number is ten limbs, by turns 26 and 25 bits wide. `mul` and `square` return limbs that are at most a little wider than
//! that ("tight") and take ones up to 2^1.75 times as wide, so one `add` or `sub` can go in between without carrying.

use core::array::from_fn;

use crate::simd::{U32x4, U64x2};

const LIMBS: usize = 10;

const fn width(i: usize) -> u32 {
    26 - (i as u32 & 1)
}

const fn mask(i: usize) -> u32 {
    (1 << width(i)) - 1
}

/// Where limb i starts.
const fn place(i: usize) -> usize {
    (51 * i).div_ceil(2)
}

/// A multiple of the prime in limbs that are `times` as wide as they need to be.
const fn multiple(times: u32) -> [u32; LIMBS] {
    let mut out = [0; LIMBS];
    let mut i = 0;
    while i < LIMBS {
        out[i] = times * (mask(i) - if i == 0 { 18 } else { 0 });
        i += 1;
    }
    out
}

const TWICE: [u32; LIMBS] = multiple(2);
const FOUR_TIMES: [u32; LIMBS] = multiple(4);

/// The body once for every number. The compiler leaves loops of this size as they are.
macro_rules! unrolled {
    ($i:ident in $($n:literal)* => $body:expr) => { $({ const $i: usize = $n; $body })* };
}

/// Adds up products of limbs column by column. `$pair` gives the two factors for limb I of the first number in column K.
macro_rules! columns {
    (($i:ident, $k:ident) => $pair:expr) => {{
        let mut sums = [(U64x2::splat(0), U64x2::splat(0)); LIMBS];
        unrolled!($k in 0 1 2 3 4 5 6 7 8 9 => {
            unrolled!($i in 0 1 2 3 4 5 6 7 8 9 => if let Some((a, b)) = $pair {
                sums[$k].0 = sums[$k].0.add(a.mul_low(b));
                sums[$k].1 = sums[$k].1.add(a.mul_high(b));
            });
        });
        Self::from_columns(sums)
    }};
}

#[inline(always)]
fn times_19(x: U32x4) -> U32x4 {
    x.shl(4).add(x.shl(1)).add(x)
}

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct F([U32x4; LIMBS]);

impl F {
    pub const ZERO: Self = Self::constant([0; 4]);
    pub const ONE: Self = Self::constant([1, 0, 0, 0]);

    /// The same number in every lane, from its 64-bit words.
    pub const fn constant(words: [u64; 4]) -> Self {
        let mut out = [U32x4::new([0; 4]); LIMBS];
        let mut i = 0;
        while i < LIMBS {
            out[i] = U32x4::new([limb(&words, i); 4]);
            i += 1;
        }
        Self(out)
    }

    /// Four numbers from their words. The top bit is left out.
    #[inline(always)]
    pub fn from_words(words: &[[u64; 4]; 4]) -> Self {
        Self(from_fn(|i| U32x4::new(from_fn(|lane| limb(&words[lane], i)))))
    }

    /// The one number below the prime, as words.
    pub fn to_words(self) -> [[u64; 4]; 4] {
        let limbs = self.canonical().0.map(U32x4::lanes);
        from_fn(|lane| {
            let mut words = [0; 4];
            for (i, limb) in limbs.iter().enumerate() {
                let (word, bit) = (place(i) / 64, place(i) % 64);
                words[word] |= (limb[lane] as u64) << bit;
                if bit > 64 - 26 && word < 3 {
                    words[word + 1] |= limb[lane] as u64 >> (64 - bit);
                }
            }
            words
        })
    }

    #[inline(always)]
    fn from_columns(sums: [(U64x2, U64x2); LIMBS]) -> Self {
        let mut limbs = [(U64x2::splat(0), U64x2::splat(0)); LIMBS];
        let (mut low, mut high) = (U64x2::splat(0), U64x2::splat(0));
        unrolled!(I in 0 1 2 3 4 5 6 7 8 9 => {
            let (a, b) = (sums[I].0.add(low), sums[I].1.add(high));
            let mask = U64x2::splat(mask(I) as u64);
            limbs[I] = (a.and(mask), b.and(mask));
            (low, high) = (a.shr(width(I)), b.shr(width(I)));
        });
        // What is above 2^255 comes back 19 times at the bottom, and can carry once more.
        let back = |carry: U64x2| {
            let two = carry.add(carry);
            let four = two.add(two);
            let eight = four.add(four);
            carry.add(two).add(eight.add(eight))
        };
        let (a, b) = (limbs[0].0.add(back(low)), limbs[0].1.add(back(high)));
        let first = U64x2::splat(mask(0) as u64);
        limbs[0] = (a.and(first), b.and(first));
        limbs[1] = (limbs[1].0.add(a.shr(width(0))), limbs[1].1.add(b.shr(width(0))));
        Self(limbs.map(|(low, high)| U64x2::narrow(low, high)))
    }

    /// Tests only: no limb is wider than `mul` and `square` can take.
    #[inline(always)]
    fn check(&self) {
        #[cfg(test)]
        for (i, limb) in self.0.iter().enumerate() {
            let most = ((1u64 << width(i)) as f64 * 2f64.powf(1.75)) as u32;
            assert!(limb.lanes().iter().all(|&x| x < most), "limb {i} is too wide");
        }
    }

    #[allow(clippy::absurd_extreme_comparisons)] // The loops are unrolled, and one of their steps is step 0.
    #[inline(never)]
    pub fn mul(&self, o: &Self) -> Self {
        self.check();
        o.check();
        let (a, b) = (&self.0, &o.0);
        // Two limbs of 25 bits meet half a bit short of their column each.
        let a2: [U32x4; LIMBS] = from_fn(|i| if i % 2 == 1 { a[i].add(a[i]) } else { a[i] });
        let b19: [U32x4; LIMBS] = from_fn(|i| times_19(b[i]));
        columns!((I, K) => {
            let j = (K + LIMBS - I) % LIMBS;
            Some((if j % 2 == 1 { a2[I] } else { a[I] }, if I > K { b19[j] } else { b[j] }))
        })
    }

    #[allow(clippy::absurd_extreme_comparisons)] // The loops are unrolled, and one of their steps is step 0.
    #[inline(never)]
    pub fn square(&self) -> Self {
        self.check();
        let a = &self.0;
        let twice: [U32x4; LIMBS] = from_fn(|i| a[i].add(a[i]));
        let by_19: [U32x4; LIMBS] = from_fn(|i| times_19(a[i]));
        let by_38: [U32x4; LIMBS] = from_fn(|i| times_19(twice[i]));
        columns!((I, K) => {
            let j = (K + LIMBS - I) % LIMBS;
            if I > j {
                None
            } else {
                let left = if I < j { twice[I] } else { a[I] };
                let both_odd = I % 2 == 1 && j % 2 == 1;
                Some((left, match (I + j >= LIMBS, both_odd) {
                    (false, false) => a[j],
                    (false, true) => twice[j],
                    (true, false) => by_19[j],
                    (true, true) => by_38[j],
                }))
            }
        })
    }

    /// `n` squarings.
    fn squared(mut self, n: usize) -> Self {
        for _ in 0..n {
            self = self.square();
        }
        self
    }

    /// Of tight numbers, for one multiplication.
    #[inline(always)]
    pub fn add(&self, o: &Self) -> Self {
        Self(from_fn(|i| self.0[i].add(o.0[i])))
    }

    /// Of tight numbers, for one multiplication.
    #[inline(always)]
    pub fn sub(&self, o: &Self) -> Self {
        Self(from_fn(|i| self.0[i].add(U32x4::splat(TWICE[i])).sub(o.0[i])))
    }

    /// Of a tight number, for one multiplication.
    #[inline(always)]
    pub fn neg(&self) -> Self {
        Self(from_fn(|i| U32x4::splat(TWICE[i]).sub(self.0[i])))
    }

    /// Of numbers that come from one `add` or `sub`; tight again.
    #[inline(always)]
    pub fn sub_wide(&self, o: &Self) -> Self {
        Self(from_fn(|i| self.0[i].add(U32x4::splat(FOUR_TIMES[i])).sub(o.0[i]))).settled()
    }

    /// One carry from each limb to the next, all at once.
    #[inline(always)]
    pub fn settled(&self) -> Self {
        let carry: [U32x4; LIMBS] = from_fn(|i| self.0[i].shr(width(i)));
        Self(from_fn(|i| {
            let from = if i == 0 { times_19(carry[LIMBS - 1]) } else { carry[i - 1] };
            self.0[i].and(U32x4::splat(mask(i))).add(from)
        }))
    }

    /// The one number below the prime.
    fn canonical(&self) -> Self {
        let mut limbs = self.settled().0;
        // Adding 19 carries out of bit 255 exactly when the number is not below the prime.
        let mut over = limbs[0].add(U32x4::splat(19)).shr(width(0));
        for (i, limb) in limbs.iter().enumerate().skip(1) {
            over = limb.add(over).shr(width(i));
        }
        let mut carry = times_19(over);
        for (i, limb) in limbs.iter_mut().enumerate() {
            let sum = limb.add(carry);
            *limb = sum.and(U32x4::splat(mask(i)));
            carry = sum.shr(width(i));
        }
        Self(limbs)
    }

    /// All ones in the lanes that hold an odd number, which is the sign RFC 9496 goes by.
    #[inline(always)]
    pub fn is_negative(&self) -> U32x4 {
        U32x4::splat(0).sub(self.canonical().0[0].and(U32x4::splat(1)))
    }

    /// All ones in the lanes where the two are the same number.
    #[inline(always)]
    pub fn equals(&self, o: &Self) -> U32x4 {
        let (a, b) = (self.canonical(), o.canonical());
        (1..LIMBS).fold(a.0[0].eq(b.0[0]), |same, i| same.and(a.0[i].eq(b.0[i])))
    }

    /// `self` where the mask is ones, `o` where it is zeros.
    #[inline(always)]
    pub fn select(&self, o: &Self, mask: U32x4) -> Self {
        Self(from_fn(|i| self.0[i].select(o.0[i], mask)))
    }

    /// The other sign where the mask is ones.
    #[inline(always)]
    pub fn negated_where(&self, mask: U32x4) -> Self {
        self.neg().select(self, mask).settled()
    }

    /// The one of x and -x that is not negative.
    #[inline(always)]
    pub fn abs(&self) -> Self {
        self.negated_where(self.is_negative())
    }

    /// x^(2^250 - 1) and x^11, which both exponentiations below begin with.
    fn power_2_250_1(&self) -> (Self, Self) {
        let x2 = self.square();
        let x9 = x2.squared(2).mul(self);
        let x11 = x9.mul(&x2);
        let e5 = x11.square().mul(&x9);
        let e10 = e5.squared(5).mul(&e5);
        let e20 = e10.squared(10).mul(&e10);
        let e40 = e20.squared(20).mul(&e20);
        let e50 = e40.squared(10).mul(&e10);
        let e100 = e50.squared(50).mul(&e50);
        let e200 = e100.squared(100).mul(&e100);
        (e200.squared(50).mul(&e50), x11)
    }

    /// 1/x, and 0 for 0.
    pub fn inverse(&self) -> Self {
        let (e250, x11) = self.power_2_250_1();
        e250.squared(5).mul(&x11)
    }

    /// x^((p - 5) / 8)
    pub fn power_p58(&self) -> Self {
        self.power_2_250_1().0.squared(2).mul(self)
    }
}

const fn limb(words: &[u64; 4], i: usize) -> u32 {
    let (word, bit) = (place(i) / 64, place(i) % 64);
    let mut limb = words[word] >> bit;
    if bit > 64 - 26 && word < 3 {
        limb |= words[word + 1] << (64 - bit);
    }
    limb as u32 & mask(i)
}

#[cfg(test)]
mod tests {
    use super::*;

    const P: [u64; 4] = [u64::MAX - 18, u64::MAX, u64::MAX, u64::MAX >> 1];

    /// Numbers all over the range, the ends included.
    fn numbers() -> Vec<[u64; 4]> {
        let mut out = vec![[0; 4], [1, 0, 0, 0], [P[0] - 1, P[1], P[2], P[3]], P, [P[0] + 1, P[1], P[2], P[3]]];
        out.extend([[u64::MAX, u64::MAX, u64::MAX, P[3]], [19, 0, 0, 0], [0, 0, 0, 1 << 62]]);
        let mut x = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x
        };
        out.extend((0..392).map(|_| [next(), next(), next(), next() >> 1]));
        out
    }

    /// The reference: schoolbook on 32-bit words, brought down by 2^256 = 38.
    fn plain(sum: impl Fn(usize) -> u128) -> [u64; 4] {
        let mut words = [0u32; 17];
        let mut carry = 0u128;
        for (i, word) in words.iter_mut().enumerate() {
            carry += if i < 16 { sum(i) } else { 0 };
            *word = carry as u32;
            carry >>= 32;
        }
        for _ in 0..3 {
            let mut carry = 0u64;
            let mut out = [0u32; 17];
            for i in 0..8 {
                carry += words[i] as u64 + 38 * words[i + 8] as u64;
                out[i] = carry as u32;
                carry >>= 32;
            }
            out[8] = carry as u32;
            words = out;
        }
        let mut out = from_fn(|i| words[2 * i] as u64 | (words[2 * i + 1] as u64) << 32);
        while !below(&out, &P) {
            out = less(&out);
        }
        out
    }

    fn below(a: &[u64; 4], b: &[u64; 4]) -> bool {
        a.iter().rev().lt(b.iter().rev())
    }

    fn less(a: &[u64; 4]) -> [u64; 4] {
        let mut borrow = false;
        from_fn(|i| {
            let (x, first) = a[i].overflowing_sub(P[i]);
            let (x, second) = x.overflowing_sub(borrow as u64);
            borrow = first || second;
            x
        })
    }

    fn word(a: &[u64; 4], i: usize) -> u128 {
        if i < 8 {
            (a[i / 2] >> (32 * (i % 2)) & 0xffff_ffff) as u128
        } else {
            0
        }
    }

    fn product(a: &[u64; 4], b: &[u64; 4]) -> [u64; 4] {
        plain(|k| (0..=k).map(|i| word(a, i) * word(b, k - i)).sum())
    }

    fn quads() -> Vec<([[u64; 4]; 4], F)> {
        numbers().chunks_exact(4).map(|c| c.try_into().unwrap()).map(|c| (c, F::from_words(&c))).collect()
    }

    #[test]
    fn arithmetic_agrees_with_long_multiplication() {
        let quads = quads();
        let one = [1, 0, 0, 0];
        for (i, (a, fa)) in quads.iter().enumerate() {
            for step in [0, 1, 7, 31] {
                let (b, fb) = &quads[(i * 3 + step) % quads.len()];
                assert_eq!(fa.mul(fb).to_words(), from_fn(|l| product(&a[l], &b[l])));
                let sum = |k: usize, l: usize| word(&a[l], k) + word(&b[l], k);
                assert_eq!(fa.add(fb).settled().to_words(), from_fn(|l| plain(|k| sum(k, l))));
                assert_eq!(fa.sub(fb).settled().add(fb).to_words(), fa.to_words());
                assert_eq!(fa.add(fb).sub_wide(&fb.add(fb)).add(fb).to_words(), fa.to_words());
            }
            assert_eq!(fa.to_words(), from_fn(|l| product(&a[l], &one)));
            assert_eq!(fa.square().to_words(), from_fn(|l| product(&a[l], &a[l])));
            assert_eq!(fa.neg().settled().add(fa).to_words(), [[0; 4]; 4]);
            let back = fa.mul(&fa.inverse()).to_words();
            assert_eq!(back, fa.to_words().map(|w| if w == [0; 4] { w } else { one }));
        }
    }

    #[test]
    fn the_widest_limbs_allowed_do_not_overflow() {
        let widest = F(from_fn(|i| U32x4::splat(((1u64 << width(i)) as f64 * 2f64.powf(1.75)) as u32 - 1)));
        let tight = F::from_words(&widest.to_words());
        let expected = tight.mul(&tight).to_words();
        assert_eq!(widest.mul(&widest).to_words(), expected);
        assert_eq!(widest.square().to_words(), expected);
    }

    #[test]
    fn signs_and_comparisons_look_at_the_number_itself() {
        let p = F::from_words(&[P; 4]);
        assert_eq!(p.equals(&F::ZERO).lanes(), [!0; 4]);
        assert_eq!(p.is_negative().lanes(), [0; 4]);
        assert_eq!(F::ONE.is_negative().lanes(), [!0; 4]);
        assert_eq!(F::ONE.neg().is_negative().lanes(), [0; 4]);
        assert_eq!(F::ONE.abs().equals(&F::ONE.neg()).lanes(), [!0; 4]);
        assert_eq!(F::ONE.equals(&F::ZERO).lanes(), [0; 4]);
    }
}
