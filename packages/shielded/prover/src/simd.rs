//! Four 32-bit lanes and two 64-bit lanes: WebAssembly's vector instructions, or plain arrays where the tests run.

#[cfg(target_arch = "wasm32")]
mod lanes {
    use core::arch::wasm32::*;

    #[derive(Clone, Copy)]
    #[repr(transparent)]
    pub struct U32x4(v128);
    #[derive(Clone, Copy)]
    #[repr(transparent)]
    pub struct U64x2(v128);

    impl U32x4 {
        #[inline(always)]
        pub const fn new(x: [u32; 4]) -> Self {
            Self(u32x4(x[0], x[1], x[2], x[3]))
        }
        #[inline(always)]
        pub fn splat(x: u32) -> Self {
            Self(u32x4_splat(x))
        }
        #[inline(always)]
        pub fn lanes(self) -> [u32; 4] {
            [
                u32x4_extract_lane::<0>(self.0),
                u32x4_extract_lane::<1>(self.0),
                u32x4_extract_lane::<2>(self.0),
                u32x4_extract_lane::<3>(self.0),
            ]
        }
        /// # Safety
        /// `at` points to four words.
        #[inline(always)]
        pub unsafe fn read(at: *const u32) -> Self {
            Self(v128_load(at.cast()))
        }
        /// # Safety
        /// `at` has room for four words.
        #[inline(always)]
        pub unsafe fn write(self, at: *mut u32) {
            v128_store(at.cast(), self.0)
        }
        #[inline(always)]
        pub fn add(self, o: Self) -> Self {
            Self(u32x4_add(self.0, o.0))
        }
        #[inline(always)]
        pub fn sub(self, o: Self) -> Self {
            Self(u32x4_sub(self.0, o.0))
        }
        /// The low 32 bits of each product.
        #[inline(always)]
        pub fn mul(self, o: Self) -> Self {
            Self(u32x4_mul(self.0, o.0))
        }
        #[inline(always)]
        pub fn and(self, o: Self) -> Self {
            Self(v128_and(self.0, o.0))
        }
        #[inline(always)]
        pub fn or(self, o: Self) -> Self {
            Self(v128_or(self.0, o.0))
        }
        #[inline(always)]
        pub fn shr(self, bits: u32) -> Self {
            Self(u32x4_shr(self.0, bits))
        }
        #[inline(always)]
        pub fn shl(self, bits: u32) -> Self {
            Self(u32x4_shl(self.0, bits))
        }
        /// All ones in the lanes that are equal.
        #[inline(always)]
        pub fn eq(self, o: Self) -> Self {
            Self(u32x4_eq(self.0, o.0))
        }
        #[inline(always)]
        pub fn any(self) -> bool {
            v128_any_true(self.0)
        }
        /// `self` where the mask is ones, `o` where it is zeros.
        #[inline(always)]
        pub fn select(self, o: Self, mask: Self) -> Self {
            Self(v128_bitselect(self.0, o.0, mask.0))
        }
        #[inline(always)]
        pub fn mul_low(self, o: Self) -> U64x2 {
            U64x2(u64x2_extmul_low_u32x4(self.0, o.0))
        }
        #[inline(always)]
        pub fn mul_high(self, o: Self) -> U64x2 {
            U64x2(u64x2_extmul_high_u32x4(self.0, o.0))
        }
        /// Rows become columns.
        #[inline(always)]
        pub fn transpose(r: [Self; 4]) -> [Self; 4] {
            let a = u32x4_shuffle::<0, 4, 1, 5>(r[0].0, r[1].0);
            let b = u32x4_shuffle::<2, 6, 3, 7>(r[0].0, r[1].0);
            let c = u32x4_shuffle::<0, 4, 1, 5>(r[2].0, r[3].0);
            let d = u32x4_shuffle::<2, 6, 3, 7>(r[2].0, r[3].0);
            [
                Self(u64x2_shuffle::<0, 2>(a, c)),
                Self(u64x2_shuffle::<1, 3>(a, c)),
                Self(u64x2_shuffle::<0, 2>(b, d)),
                Self(u64x2_shuffle::<1, 3>(b, d)),
            ]
        }
    }

    impl U64x2 {
        #[inline(always)]
        pub fn splat(x: u64) -> Self {
            Self(u64x2_splat(x))
        }
        #[inline(always)]
        pub fn add(self, o: Self) -> Self {
            Self(u64x2_add(self.0, o.0))
        }
        #[inline(always)]
        pub fn and(self, o: Self) -> Self {
            Self(v128_and(self.0, o.0))
        }
        #[inline(always)]
        pub fn shr(self, bits: u32) -> Self {
            Self(u64x2_shr(self.0, bits))
        }
        /// The low halves of four 64-bit lanes.
        #[inline(always)]
        pub fn narrow(low: Self, high: Self) -> U32x4 {
            U32x4(u32x4_shuffle::<0, 2, 4, 6>(low.0, high.0))
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod lanes {
    use std::array::from_fn;

    #[derive(Clone, Copy)]
    #[repr(C, align(16))]
    pub struct U32x4([u32; 4]);
    #[derive(Clone, Copy)]
    #[repr(C, align(16))]
    pub struct U64x2([u64; 2]);

    impl U32x4 {
        pub const fn new(x: [u32; 4]) -> Self {
            Self(x)
        }
        pub fn splat(x: u32) -> Self {
            Self([x; 4])
        }
        pub fn lanes(self) -> [u32; 4] {
            self.0
        }
        /// # Safety
        /// `at` points to four words.
        pub unsafe fn read(at: *const u32) -> Self {
            Self(at.cast::<[u32; 4]>().read_unaligned())
        }
        /// # Safety
        /// `at` has room for four words.
        pub unsafe fn write(self, at: *mut u32) {
            at.cast::<[u32; 4]>().write_unaligned(self.0)
        }
        fn map(self, o: Self, f: impl Fn(u32, u32) -> u32) -> Self {
            Self(from_fn(|i| f(self.0[i], o.0[i])))
        }
        pub fn add(self, o: Self) -> Self {
            self.map(o, u32::wrapping_add)
        }
        pub fn sub(self, o: Self) -> Self {
            self.map(o, u32::wrapping_sub)
        }
        pub fn mul(self, o: Self) -> Self {
            self.map(o, u32::wrapping_mul)
        }
        pub fn and(self, o: Self) -> Self {
            self.map(o, |a, b| a & b)
        }
        pub fn or(self, o: Self) -> Self {
            self.map(o, |a, b| a | b)
        }
        pub fn shr(self, bits: u32) -> Self {
            self.map(self, |a, _| a >> bits)
        }
        pub fn shl(self, bits: u32) -> Self {
            self.map(self, |a, _| a << bits)
        }
        pub fn eq(self, o: Self) -> Self {
            self.map(o, |a, b| if a == b { !0 } else { 0 })
        }
        pub fn any(self) -> bool {
            self.0.iter().any(|&x| x != 0)
        }
        pub fn select(self, o: Self, mask: Self) -> Self {
            Self(from_fn(|i| (self.0[i] & mask.0[i]) | (o.0[i] & !mask.0[i])))
        }
        pub fn mul_low(self, o: Self) -> U64x2 {
            U64x2(from_fn(|i| self.0[i] as u64 * o.0[i] as u64))
        }
        pub fn mul_high(self, o: Self) -> U64x2 {
            U64x2(from_fn(|i| self.0[i + 2] as u64 * o.0[i + 2] as u64))
        }
        pub fn transpose(r: [Self; 4]) -> [Self; 4] {
            from_fn(|i| Self(from_fn(|j| r[j].0[i])))
        }
    }

    impl U64x2 {
        pub fn splat(x: u64) -> Self {
            Self([x; 2])
        }
        /// Plain addition: a test that overflows it stops.
        pub fn add(self, o: Self) -> Self {
            Self(from_fn(|i| self.0[i] + o.0[i]))
        }
        pub fn and(self, o: Self) -> Self {
            Self(from_fn(|i| self.0[i] & o.0[i]))
        }
        pub fn shr(self, bits: u32) -> Self {
            Self(self.0.map(|x| x >> bits))
        }
        pub fn narrow(low: Self, high: Self) -> U32x4 {
            U32x4([low.0[0] as u32, low.0[1] as u32, high.0[0] as u32, high.0[1] as u32])
        }
    }
}

pub use lanes::*;
