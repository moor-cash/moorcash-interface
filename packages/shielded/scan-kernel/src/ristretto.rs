//! ristretto255 (RFC 9496): many points times the one scalar of a viewing key.
//!
//! Points are four to a `Quad`. Since every point is multiplied by the same number, all lanes take the same steps, and the
//! steps do not depend on the number.

use core::array::from_fn;

use crate::curve_field::F;
use crate::simd::U32x4;

const D: F = F::constant([0x75eb_4dca_1359_78a3, 0x0070_0a4d_4141_d8ab, 0x8cc7_4079_7779_e898, 0x5203_6cee_2b6f_fe73]);
/// 2 d
const D2: F = F::constant([0xebd6_9b94_26b2_f159, 0x00e0_149a_8283_b156, 0x198e_80f2_eef3_d130, 0x2406_d9dc_56df_fce7]);
/// A square root of -1.
const I: F = F::constant([0xc4ee_1b27_4a0e_a0b0, 0x2f43_1806_ad2f_e478, 0x2b4d_0099_3dfb_d7a7, 0x2b83_2480_4fc1_df0b]);
/// 1 / sqrt(-1 - d)
const INVERSE_ROOT_A_MINUS_D: F =
    F::constant([0x99c8_fdaa_805d_40ea, 0x9d2f_1617_5a41_72be, 0x16c2_7b91_fe01_d840, 0x786c_8905_cfaf_fca2]);
/// The order of the group.
const ORDER: [u64; 4] = [0x5812_631a_5cf5_d3ed, 0x14de_f9de_a2f7_9cd6, 0, 0x1000_0000_0000_0000];
/// The encoding of the generator, which stands in for strings that are no point.
const GENERATOR: [u64; 4] = [0x714e_bc6a_0aae_f2e2, 0x5f51_00c5_61a9_84a8, 0x8ddd_82a5_6a0b_e358, 0x762d_8de0_4559_a6b6];

pub type Encoding = [u64; 4];

/// (X : Y : Z : T) with x = X/Z, y = Y/Z and x y = T/Z, on -x^2 + y^2 = 1 + d x^2 y^2.
#[derive(Clone, Copy)]
struct Quad {
    x: F,
    y: F,
    z: F,
    t: F,
}

/// What a doubling or an addition leaves: x = X/Z and y = Y/T.
struct Completed {
    x: F,
    y: F,
    z: F,
    t: F,
}

/// A point to be added: Y + X, Y - X, 2 Z and 2 d T.
#[derive(Clone, Copy)]
struct Addend {
    plus: F,
    minus: F,
    z2: F,
    t2d: F,
}

impl Completed {
    /// Without T, which a doubling has no use for.
    #[inline(always)]
    fn to_double(&self) -> Quad {
        Quad { x: self.x.mul(&self.t), y: self.y.mul(&self.z), z: self.z.mul(&self.t), t: F::ZERO }
    }

    #[inline(always)]
    fn to_add(&self) -> Quad {
        Quad { t: self.x.mul(&self.y), ..self.to_double() }
    }
}

impl Quad {
    const IDENTITY: Self = Self { x: F::ZERO, y: F::ONE, z: F::ONE, t: F::ZERO };

    #[inline(always)]
    fn double(&self) -> Completed {
        let (xx, yy, zz) = (self.x.square(), self.y.square(), self.z.square());
        let sum = self.x.add(&self.y).square();
        let (y, z) = (yy.add(&xx), yy.sub(&xx));
        Completed { x: sum.sub_wide(&y), y, z, t: zz.add(&zz).sub_wide(&z) }
    }

    #[inline(always)]
    fn add(&self, o: &Addend) -> Completed {
        let (a, b) = (self.y.add(&self.x).mul(&o.plus), self.y.sub(&self.x).mul(&o.minus));
        let (c, d) = (self.t.mul(&o.t2d), self.z.mul(&o.z2));
        Completed { x: a.sub(&b), y: a.add(&b), z: d.add(&c), t: d.sub(&c) }
    }

    fn to_addend(self) -> Addend {
        let z2 = self.z.add(&self.z);
        Addend { plus: self.y.add(&self.x), minus: self.y.sub(&self.x), z2, t2d: self.t.mul(&D2) }
    }
}

impl Addend {
    #[inline(always)]
    fn select(&self, o: &Self, mask: U32x4) -> Self {
        Self {
            plus: self.plus.select(&o.plus, mask),
            minus: self.minus.select(&o.minus, mask),
            z2: self.z2.select(&o.z2, mask),
            t2d: self.t2d.select(&o.t2d, mask),
        }
    }

    fn neg(&self) -> Self {
        Self { plus: self.minus, minus: self.plus, z2: self.z2, t2d: self.t2d.neg() }
    }
}

/// A scalar for `times_each`: its half modulo the order, in 64 digits of -8 to 7. Halved, because the points are doubled on
/// their way out.
pub struct Scalar([i8; 64]);

impl Scalar {
    /// From a scalar below the order.
    pub fn new(scalar: [u64; 4]) -> Self {
        let odd = scalar[0] & 1 == 1;
        let mut carry = 0;
        let sum: [u64; 4] = from_fn(|i| {
            let sum = scalar[i] as u128 + if odd { ORDER[i] as u128 } else { 0 } + carry;
            carry = sum >> 64;
            sum as u64
        });
        let half: [u64; 4] = from_fn(|i| sum[i] >> 1 | sum.get(i + 1).map_or(0, |next| next << 63));
        let mut digits: [i8; 64] = from_fn(|i| (half[i / 16] >> (4 * (i % 16)) & 15) as i8);
        for i in 0..63 {
            let carry = (digits[i] + 8) >> 4;
            digits[i] -= carry << 4;
            digits[i + 1] += carry;
        }
        Self(digits)
    }
}

fn mask(lanes: [bool; 4]) -> U32x4 {
    U32x4::new(lanes.map(|yes| if yes { !0 } else { 0 }))
}

/// 1/sqrt(v), not negative, and in which lanes v is a square other than 0.
fn inverse_root(v: &F) -> (F, U32x4) {
    let v3 = v.square().mul(v);
    let v7 = v3.square().mul(v);
    let root = v3.mul(&v7.power_p58());
    let check = v.mul(&root.square());
    let (minus_one, minus_i) = (F::ONE.neg(), I.neg());
    let (plain, flipped) = (check.equals(&F::ONE), check.equals(&minus_one));
    let turned = flipped.or(check.equals(&minus_i));
    (root.mul(&I).select(&root, turned).abs(), plain.or(flipped))
}

/// Whether the string is the canonical one of a number, and that number is not negative.
fn is_canonical([a, b, c, d]: Encoding) -> bool {
    const TOP: u64 = u64::MAX >> 1;
    let beyond = d == TOP && c == u64::MAX && b == u64::MAX && a >= u64::MAX - 18;
    d <= TOP && a & 1 == 0 && !beyond
}

/// The points, with the generator in the lanes whose string is no point or the identity. The mask has ones in the others.
fn decode(strings: &[Encoding; 4]) -> (Quad, U32x4) {
    let canonical: [bool; 4] = from_fn(|lane| is_canonical(strings[lane]) && strings[lane] != [0; 4]);
    let (point, valid) = decode_canonical(strings);
    let valid = valid.and(mask(canonical));
    if valid.lanes() == [!0; 4] {
        return (point, valid);
    }
    let (other, _) = decode_canonical(&[GENERATOR; 4]);
    let pick = |a: &F, b: &F| a.select(b, valid);
    let (x, y) = (pick(&point.x, &other.x), pick(&point.y, &other.y));
    (Quad { x, y, z: F::ONE, t: pick(&point.t, &other.t) }, valid)
}

fn decode_canonical(strings: &[Encoding; 4]) -> (Quad, U32x4) {
    let s = F::from_words(strings);
    let ss = s.square();
    let (u1, u2) = (F::ONE.sub(&ss), F::ONE.add(&ss));
    let u2_squared = u2.square();
    let v = F::ZERO.sub_wide(&D.mul(&u1.square()).add(&u2_squared));
    let (inverse, square) = inverse_root(&v.mul(&u2_squared));
    let den_x = inverse.mul(&u2);
    let den_y = inverse.mul(&den_x).mul(&v);
    let x = s.add(&s).mul(&den_x).abs();
    let y = u1.mul(&den_y);
    let t = x.mul(&y);
    let wrong = t.is_negative().or(y.equals(&F::ZERO));
    let right = wrong.eq(U32x4::splat(0));
    (Quad { x, y, z: F::ONE, t }, square.and(right))
}

/// Half the scalar times each point.
fn times_half(point: &Quad, scalar: &Scalar) -> Quad {
    let first = point.to_addend();
    let mut points = [Quad::IDENTITY; 9];
    points[1] = *point;
    for i in 2..9 {
        points[i] = if i % 2 == 0 { points[i / 2].double() } else { points[i - 1].add(&first) }.to_add();
    }
    let multiples = points.map(Quad::to_addend);
    let digit = |i: usize| {
        let digit = scalar.0[i];
        let size = digit.unsigned_abs() as u32;
        let mut out = multiples[0];
        for (i, multiple) in multiples.iter().enumerate().skip(1) {
            out = multiple.select(&out, mask([size == i as u32; 4]));
        }
        out.neg().select(&out, mask([digit < 0; 4]))
    };
    let mut sum = Quad::IDENTITY.add(&digit(63));
    for i in (0..63).rev() {
        for _ in 0..3 {
            sum = sum.to_double().double();
        }
        sum = sum.to_double().double().to_add().add(&digit(i));
    }
    sum.to_add()
}

struct Halfway {
    e: F,
    f: F,
    g: F,
    h: F,
    eg: F,
    fh: F,
}

impl Halfway {
    fn new(p: &Quad) -> Self {
        let zz = p.z.square();
        let dtt = p.t.square().mul(&D);
        let e = p.x.mul(&p.y.add(&p.y));
        let (f, g, h) = (zz.add(&dtt).settled(), p.y.square().add(&p.x.square()).settled(), zz.sub(&dtt).settled());
        Self { eg: e.mul(&g), fh: f.mul(&h), e, f, g, h }
    }

    /// The encoding of twice the point, given 1 / (e f g h).
    fn encode(&self, inverse: &F) -> [Encoding; 4] {
        let (z_inverse, t_inverse) = (self.eg.mul(inverse), self.fh.mul(inverse));
        let turn = self.eg.mul(&z_inverse).is_negative();
        let e = self.g.select(&self.e, turn);
        let g = self.e.neg().settled().select(&self.g, turn);
        let h = self.f.mul(&I).select(&self.h, turn);
        let magic = I.select(&INVERSE_ROOT_A_MINUS_D, turn);
        let g = g.negated_where(h.mul(&e).mul(&z_inverse).is_negative());
        h.sub(&g).mul(&magic.mul(&g.mul(&t_inverse))).abs().to_words()
    }
}

/// Points worked on together: they share one inversion.
pub const TOGETHER: usize = 64;

/// The encoding of the scalar times each point, or None where the string is no point or the identity.
pub fn times_each(points: &[Encoding], scalar: &Scalar, out: &mut [Option<Encoding>]) {
    for (points, out) in points.chunks(TOGETHER).zip(out.chunks_mut(TOGETHER)) {
        let quads: Vec<(Halfway, U32x4)> = points
            .chunks(4)
            .map(|quad| {
                let (point, valid) = decode(&from_fn(|lane| quad.get(lane).copied().unwrap_or([0; 4])));
                (Halfway::new(&times_half(&point, scalar)), valid)
            })
            .collect();
        // One inversion for all: the product of everything, then each factor taken out again from the end.
        let factors: Vec<F> = quads.iter().map(|(half, _)| half.eg.mul(&half.fh)).collect();
        let mut before = Vec::with_capacity(factors.len());
        let mut product = F::ONE;
        for factor in &factors {
            before.push(product);
            product = product.mul(factor);
        }
        let mut inverse = product.inverse();
        for (i, (half, valid)) in quads.iter().enumerate().rev() {
            let encodings = half.encode(&inverse.mul(&before[i]));
            inverse = inverse.mul(&factors[i]);
            let valid = valid.lanes();
            for (lane, out) in out[4 * i..].iter_mut().take(4).enumerate() {
                *out = (valid[lane] != 0).then_some(encodings[lane]);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use curve25519_dalek::constants::RISTRETTO_BASEPOINT_POINT;
    use curve25519_dalek::ristretto::{CompressedRistretto, RistrettoPoint};
    use curve25519_dalek::scalar::Scalar as Number;

    fn words(bytes: &[u8; 32]) -> Encoding {
        from_fn(|i| u64::from_le_bytes(bytes[8 * i..8 * i + 8].try_into().unwrap()))
    }

    fn bytes(words: &Encoding) -> [u8; 32] {
        from_fn(|i| words[i / 8].to_le_bytes()[i % 8])
    }

    fn number(seed: u64) -> Number {
        let mut x = seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1;
        let wide: [u8; 64] = from_fn(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x >> 24) as u8
        });
        Number::from_bytes_mod_order_wide(&wide)
    }

    /// What another implementation makes of the same string and scalar.
    fn expected(string: &Encoding, scalar: &Number) -> Option<Encoding> {
        let point = CompressedRistretto(bytes(string)).decompress()?;
        (point != RistrettoPoint::default()).then(|| words(&(point * scalar).compress().0))
    }

    fn agrees(strings: &[Encoding], scalar: &Number) {
        let mut out = vec![None; strings.len()];
        times_each(strings, &Scalar::new(words(&scalar.to_bytes())), &mut out);
        for (i, (string, out)) in strings.iter().zip(&out).enumerate() {
            assert_eq!(*out, expected(string, scalar), "string {i} of {}", strings.len());
        }
    }

    #[test]
    fn multiplies_as_another_implementation_does() {
        let points: Vec<Encoding> = (0..1000).map(|i| words(&(RISTRETTO_BASEPOINT_POINT * number(i)).compress().0)).collect();
        agrees(&points, &number(5000));
        for (i, count) in [1, 2, 3, 4, 5, 63, 64, 65, 130].into_iter().enumerate() {
            agrees(&points[..count], &number(6000 + i as u64));
        }
        for seed in 0..200 {
            agrees(&points[seed..seed + 4], &number(7000 + seed as u64));
        }
        for small in [1u64, 2, 3, 7, 8, 9, 15, 16, 17, 255, 256] {
            agrees(&points[..4], &Number::from(small));
            agrees(&points[..4], &-Number::from(small));
        }
    }

    /// A sender can put anything in the place of a point. It must not change what the points beside it give.
    #[test]
    fn strings_that_are_no_point_are_told_apart() {
        let scalar = number(1);
        let good = words(&(RISTRETTO_BASEPOINT_POINT * number(2)).compress().0);
        let p = [u64::MAX - 18, u64::MAX, u64::MAX, u64::MAX >> 1];
        let mut strings = vec![[0; 4], p, [p[0] + 1, p[1], p[2], p[3]], [p[0] - 1, p[1], p[2], p[3]], [u64::MAX; 4]];
        strings.extend([[good[0], good[1], good[2], good[3] | 1 << 63], [good[0] | 1, good[1], good[2], good[3]]]);
        strings.extend((0..64).map(|bit| [1 << bit, 0, 0, 0]));
        strings.extend((0..2000).map(|i| words(&number(9000 + i).to_bytes())));
        let refused = strings.iter().filter(|s| expected(s, &scalar).is_none()).count();
        assert!(refused > 1000 && refused < strings.len(), "{refused}");
        agrees(&strings, &scalar);
        for lane in 0..4 {
            for bad in &strings[..70] {
                let mut quad = [good; 4];
                quad[lane] = *bad;
                agrees(&quad, &scalar);
            }
        }
    }

    /// Appendix A.1 of RFC 9496: the first multiples of the generator.
    #[test]
    fn gives_the_multiples_of_the_standard() {
        let hex = |s: &str| from_fn(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap());
        let known = [
            "e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76",
            "6a493210f7499cd17fecb510ae0cea23a110e8d5b901f8acadd3095c73a3b919",
            "94741f5d5d52755ece4f23f044ee27d5d1ea1e2bd196b462166b16152a9d0259",
        ];
        for (i, known) in known.iter().enumerate() {
            let mut out = [None; 1];
            times_each(&[GENERATOR], &Scalar::new([i as u64 + 1, 0, 0, 0]), &mut out);
            assert_eq!(out[0].map(|out| bytes(&out)), Some(hex(known)));
        }
    }
}
