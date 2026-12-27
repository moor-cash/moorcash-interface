//! The sum of many points, each times its scalar, which is nearly all the work of a proof.
//!
//! Three things keep it short. The curves have maps that multiply a point by a large constant at the price of a coordinate or
//! two, so a scalar is cut into pieces of 128 bits (G1) or 64 bits (G2) that go to different points. The pieces are read in
//! signed digits, so a window needs half the buckets. And a bucket is emptied by adding its points in pairs, in the affine
//! form that takes the fewest products: thousands of pairs share one inversion.

use core::array::from_fn;
use core::ptr;

use ark_bls12_381::{Fq, Fq2, Fr, G1Projective, G2Projective};
use ark_ec::{AffineRepr, CurveGroup, PrimeGroup};
use ark_ff::{AdditiveGroup, BigInt, BigInteger, Field, MontFp, PrimeField};

use crate::field::{Base, Border, Coordinate, Fp2x4, Fp4};
use crate::simd::U32x4;

/// The parameter of the curve is minus this.
const Z: u64 = 0xd201_0000_0001_0000;
/// Pairs that share an inversion.
const BATCH: usize = 2048;
/// 32-bit words of the largest point: two coordinates of two numbers of 13 limbs.
const MOST_WORDS: usize = 52;

type Point = *const u32;

pub trait Curve {
    type Coordinate: Coordinate;
    type Group: CurveGroup<ScalarField = Fr>;
    /// How many pieces a scalar is cut into, and how many bits a piece has.
    const PIECES: usize;
    const PIECE_BITS: usize;
    /// 32-bit words of a coordinate as the proving key stores it.
    const KEY_WORDS: usize;
    fn coordinate(words: &[U32x4], border: &Border<Base, 13>) -> Self::Coordinate;
    /// The points that the pieces of a scalar go to, the first being the point itself.
    fn images(x: Self::Coordinate, y: Self::Coordinate, maps: &Maps) -> [[Self::Coordinate; 2]; 4];
    fn pieces(scalar: BigInt<4>) -> [u128; 4];
    /// From x = X/Z, y = Y/Z.
    fn to_ark(point: [Self::Coordinate; 3], border: &Border<Base, 13>) -> [Self::Group; 4];
}

/// (x, y) -> (CUBE_ROOT x, -y) multiplies a point of G1 by z^2.
const CUBE_ROOT: Fq =
    MontFp!("793479390729215512621379701633421447060886740281060493010456487427281649075476305620758731620350");
/// (x, y) -> (PSI_X conj x, PSI_Y conj y) multiplies a point of G2 by -z.
const PSI_X: Fq2 = Fq2::new(
    MontFp!("0"),
    MontFp!(
        "4002409555221667392624310435006688643935503118305586438271171395842971157480381377015405980053539358417135540939437"
    ),
);
const PSI_Y: Fq2 = Fq2::new(
    MontFp!(
        "2973677408986561043442465346520108879172042883009249989176415018091420807192182638567116318576472649347015917690530"
    ),
    MontFp!(
        "1028732146235106349975324479215795277384839936929757896155643118032610843298655225875571310552543014690878354869257"
    ),
);
/// The same map twice: (x, y) -> (PSI2_X x, -y).
const PSI2_X: Fq = MontFp!(
    "4002409555221667392624310435006688643935503118305586438271171395842971157480381377015405980053539358417135540939436"
);

/// The constants of the maps, ready for use.
pub struct Maps {
    cube_root: Fp4,
    psi_x: Fp2x4,
    psi_y: Fp2x4,
    psi2_x: Fp4,
}

impl Maps {
    fn new(border: &Border<Base, 13>) -> Self {
        let splat = |x: Fq| Fp4::from_ark([x; 4], border);
        let splat2 = |x: Fq2| Fp2x4 { a: splat(x.c0), b: splat(x.c1) };
        Self { cube_root: splat(CUBE_ROOT), psi_x: splat2(PSI_X), psi_y: splat2(PSI_Y), psi2_x: splat(PSI2_X) }
    }
}

fn negated<F: Coordinate>(y: F) -> F {
    F::from_limbs(|_| U32x4::splat(0)).sub(y, 2)
}

/// The quotient and the rest of a division by z^2, for a number below z^4.
fn divide_by_z2(number: BigInt<4>) -> (u128, u128) {
    const Z2: u128 = Z as u128 * Z as u128;
    let [a, b, c, d] = number.0;
    // Schoolbook division in halves of 64 bits, the divisor's top bit being set.
    let step = |rest: u128, next: u64| -> (u64, u128) {
        let (top, low) = ((Z2 >> 64) as u64, Z2 as u64);
        let mut digit = (rest / top as u128).min(u64::MAX as u128);
        let mut left = rest - digit * top as u128;
        while left >> 64 == 0 && digit * low as u128 > (left << 64 | next as u128) {
            digit -= 1;
            left += top as u128;
        }
        (digit as u64, (rest << 64 | next as u128).wrapping_sub(digit.wrapping_mul(Z2)))
    };
    let (high, rest) = step((d as u128) << 64 | c as u128, b);
    let (low, rest) = step(rest, a);
    ((high as u128) << 64 | low as u128, rest)
}

pub struct G1;
pub struct G2;

impl Curve for G1 {
    type Coordinate = Fp4;
    type Group = G1Projective;
    const PIECES: usize = 2;
    const PIECE_BITS: usize = 128;
    const KEY_WORDS: usize = 12;

    #[inline(always)]
    fn coordinate(words: &[U32x4], border: &Border<Base, 13>) -> Fp4 {
        Fp4::from_words(words).mul(border.from_ark)
    }

    #[inline(always)]
    fn images(x: Fp4, y: Fp4, maps: &Maps) -> [[Fp4; 2]; 4] {
        [[x, y], [x.mul(maps.cube_root), negated(y)], [x, y], [x, y]]
    }

    fn pieces(scalar: BigInt<4>) -> [u128; 4] {
        let (high, low) = divide_by_z2(scalar);
        [low, high, 0, 0]
    }

    fn to_ark([x, y, z]: [Fp4; 3], border: &Border<Base, 13>) -> [G1Projective; 4] {
        let [x, y, z] = [x, y, z].map(|c| c.to_ark(border));
        from_fn(|i| G1Projective::new_unchecked(x[i] * z[i], y[i] * z[i].square(), z[i]))
    }
}

impl Curve for G2 {
    type Coordinate = Fp2x4;
    type Group = G2Projective;
    const PIECES: usize = 4;
    const PIECE_BITS: usize = 64;
    const KEY_WORDS: usize = 24;

    #[inline(always)]
    fn coordinate(words: &[U32x4], border: &Border<Base, 13>) -> Fp2x4 {
        Fp2x4 { a: G1::coordinate(&words[..12], border), b: G1::coordinate(&words[12..], border) }
    }

    #[inline(always)]
    fn images(x: Fp2x4, y: Fp2x4, maps: &Maps) -> [[Fp2x4; 2]; 4] {
        let conjugate = |c: Fp2x4| Fp2x4 { a: c.a, b: negated(c.b) };
        let twice = |c: Fp2x4| Fp2x4 { a: c.a.mul(maps.psi2_x), b: c.b.mul(maps.psi2_x) };
        let (psi_x, psi_y) = (conjugate(x).mul(maps.psi_x), conjugate(y).mul(maps.psi_y));
        // Times 1, z, z^2 and z^3, where the map itself is a product with -z.
        [[x, y], [psi_x, negated(psi_y)], [twice(x), negated(y)], [twice(psi_x), psi_y]]
    }

    fn pieces(scalar: BigInt<4>) -> [u128; 4] {
        let (high, low) = divide_by_z2(scalar);
        let z = Z as u128;
        [low % z, low / z, high % z, high / z]
    }

    fn to_ark([x, y, z]: [Fp2x4; 3], border: &Border<Base, 13>) -> [G2Projective; 4] {
        let [x, y, z] = [x, y, z].map(|c| {
            let (a, b) = (c.a.to_ark(border), c.b.to_ark(border));
            from_fn::<Fq2, 4, _>(|i| Fq2::new(a[i], b[i]))
        });
        from_fn(|i| G2Projective::new_unchecked(x[i] * z[i], y[i] * z[i].square(), z[i]))
    }
}

/// Words of a point in memory: both coordinates, rounded up to whole vectors.
const fn point_words<F: Coordinate>() -> usize {
    (2 * F::LIMBS).next_multiple_of(4)
}

/// The x of four points from anywhere in memory, side by side.
///
/// # Safety
/// Each pointer holds a point.
#[inline(always)]
unsafe fn gather_x<F: Coordinate>(from: [Point; 4]) -> F {
    let mut limbs = [U32x4::splat(0); MOST_WORDS];
    for block in (0..F::LIMBS).step_by(4) {
        let columns = U32x4::transpose(from.map(|p| U32x4::read(p.add(block))));
        limbs[block..block + 4].copy_from_slice(&columns);
    }
    F::from_limbs(|i| limbs[i])
}

/// As `gather_x`, with their y.
///
/// # Safety
/// Each pointer holds a point.
#[inline(always)]
unsafe fn gather<F: Coordinate>(from: [Point; 4]) -> [F; 2] {
    let mut limbs = [U32x4::splat(0); MOST_WORDS];
    for block in (0..point_words::<F>()).step_by(4) {
        let columns = U32x4::transpose(from.map(|p| U32x4::read(p.add(block))));
        limbs[block..block + 4].copy_from_slice(&columns);
    }
    [F::from_limbs(|i| limbs[i]), F::from_limbs(|i| limbs[F::LIMBS + i])]
}

/// # Safety
/// Each pointer has room for a point.
#[inline(always)]
unsafe fn scatter<F: Coordinate>([x, y]: [F; 2], to: [*mut u32; 4]) {
    let mut limbs = [U32x4::splat(0); MOST_WORDS];
    for i in 0..F::LIMBS {
        limbs[i] = x.limb(i);
        limbs[F::LIMBS + i] = y.limb(i);
    }
    for block in (0..point_words::<F>()).step_by(4) {
        let rows = U32x4::transpose(from_fn(|i| limbs[block + i]));
        for (row, to) in rows.into_iter().zip(to) {
            row.write(to.add(block));
        }
    }
}

/// Two points and the place of their sum, all counted in points. The lowest bit of `a` and `b` says whether to negate them.
#[derive(Clone, Copy)]
struct Pair {
    a: u32,
    b: u32,
    to: u32,
}

/// Turns the points of a window into one point per bucket.
struct Buckets<C: Curve> {
    border: Border<Base, 13>,
    /// The first place of each bucket in `work`, and how many points stand there.
    start: Vec<u32>,
    count: Vec<u32>,
    /// Points; the last places are for filling up a batch.
    work: Vec<U32x4>,
    pairs: Vec<Pair>,
    /// The product of the differences of all groups of pairs after this one.
    products: Vec<C::Coordinate>,
    /// What is owed for pairs that had no affine sum.
    owed: C::Group,
}

impl<C: Curve> Buckets<C> {
    const WORDS: usize = point_words::<C::Coordinate>();

    fn new(buckets: usize, points: usize) -> Self {
        let places = points / 2 + buckets + 4;
        let mut new = Self {
            border: Border::<Base, 13>::new(),
            start: vec![0; buckets],
            count: vec![0; buckets],
            work: vec![U32x4::splat(0); places * Self::WORDS / 4],
            pairs: Vec::with_capacity(BATCH + 4),
            products: Vec::with_capacity(BATCH / 4),
            owed: C::Group::ZERO,
        };
        // Two points with a sum, for the lanes of a last group that no pair is left for, and a place for that sum.
        let g = C::Group::generator();
        new.put(new.spare(), g);
        new.put(new.spare() + 1, g.double());
        new
    }

    fn places(&self) -> usize {
        self.work.len() * 4 / Self::WORDS
    }

    fn spare(&self) -> usize {
        self.places() - 3
    }

    fn place(&mut self, i: usize) -> *mut u32 {
        assert!(i < self.places());
        unsafe { self.work.as_mut_ptr().cast::<u32>().add(i * Self::WORDS) }
    }

    fn put(&mut self, i: usize, point: C::Group) {
        let [x, y] = affine::<C>(point, &self.border);
        let to = self.place(i);
        unsafe { scatter([x, y], [to; 4]) }
    }

    /// `entries` holds the points of every bucket after one another, `counts` how many there are of each. A point is its place in
    /// `points`, twice, plus one to negate it.
    fn fill(&mut self, points: &[U32x4], entries: &[u32], counts: &[u32]) {
        self.owed = C::Group::ZERO;
        let mut place = 0;
        for (bucket, &count) in counts.iter().enumerate() {
            self.start[bucket] = place;
            self.count[bucket] = count.div_ceil(2);
            place += count.div_ceil(2);
        }
        assert!(place as usize <= self.spare());

        let mut rest = entries;
        for (bucket, &count) in counts.iter().enumerate() {
            let (own, others) = rest.split_at(count as usize);
            rest = others;
            let mut to = self.start[bucket];
            let (single, paired) = own.split_at(own.len() % 2);
            if let &[entry] = single {
                self.copy(points, entry, to as usize);
                to += 1;
            }
            for pair in paired.chunks_exact(2) {
                self.pair(points.as_ptr().cast(), true, Pair { a: pair[0], b: pair[1], to });
                to += 1;
            }
        }
        self.add_pairs(points.as_ptr().cast(), true);

        while self.count.iter().any(|&count| count > 1) {
            let work = self.work.as_ptr().cast();
            for bucket in 0..self.count.len() {
                let (count, start) = (self.count[bucket], self.start[bucket]);
                let single = count % 2;
                for i in 0..count / 2 {
                    let a = start + single + 2 * i;
                    self.pair(work, false, Pair { a: 2 * a, b: 2 * a + 2, to: start + single + i });
                }
                self.count[bucket] = count.div_ceil(2);
            }
            self.add_pairs(work, false);
        }
    }

    fn copy(&mut self, points: &[U32x4], entry: u32, to: usize) {
        let to = self.place(to);
        unsafe {
            let from = points.as_ptr().cast::<u32>().add((entry >> 1) as usize * Self::WORDS);
            let [x, y] = gather::<C::Coordinate>([from; 4]);
            scatter([x, if entry & 1 == 1 { negated(y) } else { y }], [to; 4]);
        }
    }

    #[inline(always)]
    fn pair(&mut self, points: Point, signed: bool, pair: Pair) {
        self.pairs.push(pair);
        if self.pairs.len() == BATCH {
            self.add_pairs(points, signed);
        }
    }

    /// Adds up the pairs collected so far. A sum may stand where a point of its own pair or an earlier one stood, never a later
    /// one, so the sums are written in order.
    fn add_pairs(&mut self, points: Point, signed: bool) {
        if self.pairs.is_empty() {
            return;
        }
        while !self.pairs.len().is_multiple_of(4) {
            self.pairs.push(Pair { a: u32::MAX, b: u32::MAX, to: self.spare() as u32 + 2 });
        }
        let mut late = Vec::new();
        let inverse = loop {
            match self.multiply_differences(points).invert(&self.border) {
                Some(inverse) => break inverse,
                None => self.set_apart(points, signed, &mut late),
            }
        };
        self.write_sums(points, signed, inverse);
        for (to, sum) in late {
            self.put(to, sum);
        }
        self.pairs.clear();
    }

    /// The points of a group of four pairs, and all ones in the lanes to negate.
    #[inline(always)]
    fn group(&self, points: Point, pairs: &[Pair]) -> [([Point; 4], U32x4); 2] {
        let spare = unsafe { self.work.as_ptr().cast::<u32>().add(self.spare() * Self::WORDS) };
        let side = |entry: fn(&Pair) -> u32, spare: Point| {
            let entries: [u32; 4] = from_fn(|i| entry(&pairs[i]));
            let at = entries.map(|e| match e {
                u32::MAX => spare,
                _ => unsafe { points.add((e >> 1) as usize * Self::WORDS) },
            });
            (at, U32x4::new(entries.map(|e| if e == u32::MAX { 0 } else { (e & 1).wrapping_neg() })))
        };
        [side(|p| p.a, spare), side(|p| p.b, unsafe { spare.add(Self::WORDS) })]
    }

    fn multiply_differences(&mut self, points: Point) -> C::Coordinate {
        self.products.clear();
        let mut product = C::Coordinate::from_limbs(|_| U32x4::splat(0));
        for (i, pairs) in self.pairs.rchunks_exact(4).enumerate() {
            let [(a, _), (b, _)] = self.group(points, pairs);
            let (ax, bx) = unsafe { (gather_x::<C::Coordinate>(a), gather_x::<C::Coordinate>(b)) };
            let difference = bx.sub(ax, 2);
            self.products.push(product);
            product = if i == 0 { difference } else { product.mul(difference) };
        }
        product.reduce(4)
    }

    fn write_sums(&mut self, points: Point, signed: bool, mut inverse: C::Coordinate) {
        let work = self.work.as_mut_ptr().cast::<u32>();
        let groups = self.products.len();
        for (i, pairs) in self.pairs.chunks_exact(4).enumerate() {
            let [(a, negate_a), (b, negate_b)] = self.group(points, pairs);
            let ([ax, mut ay], [bx, mut by]) = unsafe { (gather::<C::Coordinate>(a), gather::<C::Coordinate>(b)) };
            if signed {
                ay = negated(ay).select(ay, negate_a);
                by = negated(by).select(by, negate_b);
            }
            let own = if i == groups - 1 { inverse } else { inverse.mul(self.products[groups - 1 - i]) };
            inverse = inverse.mul(bx.sub(ax, 2));
            let slope = by.sub(ay, 2).mul(own);
            let x = slope.sqr().sub(ax.add(bx), 4).reduce(8);
            let y = slope.mul(ax.sub(x, 2)).sub(ay, 2).reduce(4);
            unsafe { scatter([x, y], from_fn(|lane| work.add(pairs[lane].to as usize * Self::WORDS))) }
        }
    }

    /// Takes out the pairs whose points have the same x, which the affine formula cannot add. They do not come up unless the key
    /// lists a point twice. Of two equal points the double is written later, and two opposite ones leave the generator in
    /// their place, which is then taken off the result.
    #[cold]
    fn set_apart(&mut self, points: Point, signed: bool, late: &mut Vec<(usize, C::Group)>) {
        let one = unit::<C>(&self.border);
        for group in 0..self.pairs.len() / 4 {
            let pairs: [Pair; 4] = from_fn(|i| self.pairs[4 * group + i]);
            let [(a, negate_a), (b, negate_b)] = self.group(points, &pairs);
            let ([ax, ay], [bx, by]) = unsafe { (gather::<C::Coordinate>(a), gather::<C::Coordinate>(b)) };
            let same = bx.sub(ax, 2).reduce(4).is_zero();
            if !same.any() {
                continue;
            }
            let negate = |y: C::Coordinate, lanes| if signed { negated(y).select(y, lanes) } else { y };
            let (ay, by) = (negate(ay, negate_a), negate(by, negate_b));
            let equal = by.sub(ay, 2).reduce(4).is_zero().lanes();
            let left = C::to_ark([ax, ay, one], &self.border);
            for lane in (0..4).filter(|&lane| same.lanes()[lane] != 0) {
                let to = pairs[lane].to as usize;
                let sum = if equal[lane] != 0 {
                    left[lane].double()
                } else {
                    let weight = self.start.partition_point(|&start| start as usize <= to) as u64;
                    self.owed += C::Group::generator() * Fr::from(weight);
                    C::Group::generator()
                };
                late.push((to, sum));
                self.pairs[4 * group + lane] = Pair { a: u32::MAX, b: u32::MAX, to: self.spare() as u32 + 2 };
            }
        }
    }

    /// The point of each bucket times the number of the bucket, counted from one, added up: running sums over a quarter of the
    /// buckets in each lane.
    fn weigh(&mut self) -> C::Group {
        let quarter = self.count.len() / 4;
        let work: Point = self.work.as_ptr().cast();
        let (zero, one) = (C::Coordinate::from_limbs(|_| U32x4::splat(0)), unit::<C>(&self.border));
        let nothing = [zero, one, zero];
        let (mut sum, mut total) = (nothing, nothing);
        for i in (0..quarter).rev() {
            let full = U32x4::new(from_fn(|lane| if self.count[lane * quarter + i] == 0 { 0 } else { u32::MAX }));
            let at = from_fn(|lane| unsafe { work.add(self.start[lane * quarter + i] as usize * Self::WORDS) });
            let [x, y] = unsafe { gather::<C::Coordinate>(at) };
            let point = [x.select(zero, full), y.select(one, full), one.select(zero, full)];
            sum = add::<C::Coordinate>(sum, point);
            total = add::<C::Coordinate>(total, sum);
        }
        let (sums, totals) = (C::to_ark(sum, &self.border), C::to_ark(total, &self.border));
        // The lanes began at 0, 1, 2 and 3 quarters.
        let mut ahead = sums[1] + (sums[2] + sums[3]).double() + sums[3];
        for _ in 0..quarter.trailing_zeros() {
            ahead.double_in_place();
        }
        totals.into_iter().sum::<C::Group>() + ahead - self.owed
    }
}

fn unit<C: Curve>(border: &Border<Base, 13>) -> C::Coordinate {
    let one = Fp4::from_ark([Fq::ONE; 4], border);
    C::Coordinate::from_limbs(|i| if i < 13 { one.limb(i) } else { U32x4::splat(0) })
}

fn affine<C: Curve>(point: C::Group, border: &Border<Base, 13>) -> [C::Coordinate; 2] {
    let point = point.into_affine();
    let (x, y) = point.xy().expect("not the point at infinity");
    [x, y].map(|c| {
        let parts: Vec<Fp4> = c.to_base_prime_field_elements().map(|part| from_prime_field(part, border)).collect();
        C::Coordinate::from_limbs(|i| parts[i / 13].limb(i % 13))
    })
}

fn from_prime_field<P: PrimeField>(number: P, border: &Border<Base, 13>) -> Fp4 {
    let number = Fq::from_le_bytes_mod_order(&number.into_bigint().to_bytes_le());
    Fp4::from_ark([number; 4], border)
}

/// The sum of any two points, equal, opposite or at infinity, in coordinates with x = X/Z and y = Y/Z.
/// Renes, Costello and Batina, https://eprint.iacr.org/2015/1060, algorithm 7. Takes and returns numbers below 4 p.
#[inline(always)]
fn add<F: Coordinate>([x1, y1, z1]: [F; 3], [x2, y2, z2]: [F; 3]) -> [F; 3] {
    let (xx, yy, zz) = (x1.mul(x2), y1.mul(y2), z1.mul(z2));
    let xy = x1.add(y1).mul(x2.add(y2)).sub(xx.add(yy), 4);
    let yz = y1.add(z1).mul(y2.add(z2)).sub(yy.add(zz), 4);
    let xz = x1.add(z1).mul(x2.add(z2)).sub(xx.add(zz), 4).reduce(8).times_3b();
    let xx3 = xx.add(xx).add(xx);
    let zz = zz.times_3b();
    let (plus, minus) = (yy.add(zz), yy.sub(zz, 2));
    [xy.mul(minus).sub(yz.mul(xz), 2), minus.mul(plus).add(xz.mul(xx3)), plus.mul(yz).add(xx3.mul(xy))]
}

/// The window that needs the fewest products. Windows that end exactly where the pieces do would leave no room for the carry.
fn window(points: usize, piece_bits: usize) -> usize {
    (3..=16)
        .filter(|bits| 128 % bits != 0)
        .min_by_key(|&bits| (piece_bits / bits + 1) * (6 * points + 24 * (1 << (bits - 1))))
        .unwrap()
}

/// The sum of `count` points of the proving key, each times its scalar.
///
/// # Safety
/// `points` holds the points as snarkjs stores them, `scalars` a plain 256-bit number below the group order for each.
pub unsafe fn sum<C: Curve>(points: Point, scalars: *const [u64; 4], count: usize) -> C::Group {
    let border = Border::<Base, 13>::new();
    let maps = Maps::new(&border);
    let key_words = 2 * C::KEY_WORDS;
    let words = point_words::<C::Coordinate>();

    // The key has points at infinity, for signals a query does not use.
    let used: Vec<usize> =
        (0..count).filter(|i| (0..key_words).step_by(4).any(|w| U32x4::read(points.add(i * key_words + w)).any())).collect();
    if used.is_empty() {
        return C::Group::ZERO;
    }
    let total = used.len() * C::PIECES;
    let mut images = vec![U32x4::splat(0); total.next_multiple_of(4 * C::PIECES) * words / 4];
    let mut pieces = Vec::with_capacity(total + 4 * C::PIECES);
    for (group, four) in used.chunks(4).enumerate() {
        let index: [usize; 4] = from_fn(|lane| four[lane.min(four.len() - 1)]);
        let mut key = [U32x4::splat(0); 48];
        for block in (0..key_words).step_by(4) {
            let columns = U32x4::transpose(index.map(|i| U32x4::read(points.add(i * key_words + block))));
            key[block..block + 4].copy_from_slice(&columns);
        }
        let x = C::coordinate(&key[..C::KEY_WORDS], &border);
        let y = C::coordinate(&key[C::KEY_WORDS..key_words], &border);
        let to = images.as_mut_ptr().cast::<u32>().add(group * 4 * C::PIECES * words);
        for (piece, image) in C::images(x, y, &maps).into_iter().take(C::PIECES).enumerate() {
            scatter(image, from_fn(|lane| to.add((lane * C::PIECES + piece) * words)));
        }
        for &i in four {
            pieces.extend_from_slice(&C::pieces(BigInt(ptr::read_unaligned(scalars.add(i))))[..C::PIECES]);
        }
    }
    sum_pieces::<C>(&images, &mut pieces)
}

/// The sum of the points times pieces of `PIECE_BITS` bits.
fn sum_pieces<C: Curve>(points: &[U32x4], pieces: &mut [u128]) -> C::Group {
    let bits = window(pieces.len(), C::PIECE_BITS);
    let windows = C::PIECE_BITS / bits + 1;
    let half = 1u32 << (bits - 1);
    // Half a window added to each but the last, and taken off its digit again, makes the digits signed without a carry.
    let shift: u128 = (0..windows - 1).map(|w| (half as u128) << (w * bits)).sum();
    pieces.iter_mut().for_each(|piece| *piece += shift);

    let mut buckets = Buckets::<C>::new(half as usize, pieces.len());
    let mut digits = vec![0i32; pieces.len()];
    let mut entries = vec![0u32; pieces.len()];
    let mut counts = vec![0u32; half as usize];
    let mut ends = vec![0u32; half as usize];
    let mut result = C::Group::ZERO;
    for window in (0..windows).rev() {
        let taken = if window == windows - 1 { 0 } else { half as i32 };
        counts.fill(0);
        for (digit, piece) in digits.iter_mut().zip(pieces.iter()) {
            *digit = ((piece >> (window * bits)) as u32 & (2 * half - 1)) as i32 - taken;
            if *digit != 0 {
                counts[digit.unsigned_abs() as usize - 1] += 1;
            }
        }
        let mut end = 0;
        for (place, count) in ends.iter_mut().zip(&counts) {
            *place = end;
            end += count;
        }
        for (i, &digit) in digits.iter().enumerate().filter(|(_, &digit)| digit != 0) {
            let place = &mut ends[digit.unsigned_abs() as usize - 1];
            entries[*place as usize] = 2 * i as u32 + (digit < 0) as u32;
            *place += 1;
        }
        for _ in 0..bits {
            result.double_in_place();
        }
        buckets.fill(points, &entries[..end as usize], &counts);
        result += buckets.weigh();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use ark_bls12_381::{G1Affine, G2Affine};

    fn random_scalars(count: usize, seed: u64) -> Vec<Fr> {
        let mut x = Fr::from(seed);
        (0..count)
            .map(|_| {
                x = x.square() + Fr::from(seed);
                x
            })
            .collect()
    }

    fn multiples<G: CurveGroup<ScalarField = Fr>>(by: &[Fr]) -> Vec<G::Affine> {
        G::normalize_batch(&by.iter().map(|s| G::generator() * s).collect::<Vec<_>>())
    }

    fn stored(parts: &[Fq]) -> Vec<u64> {
        parts.iter().flat_map(|c| c.0 .0).collect()
    }
    fn stored_g1(p: &G1Affine) -> Vec<u64> {
        if p.is_zero() {
            vec![0; 12]
        } else {
            stored(&[p.x, p.y])
        }
    }
    fn stored_g2(p: &G2Affine) -> Vec<u64> {
        if p.is_zero() {
            vec![0; 24]
        } else {
            stored(&[p.x.c0, p.x.c1, p.y.c0, p.y.c1])
        }
    }

    /// Every point is a known multiple of the generator, so the right sum is one product.
    fn check<C: Curve>(by: &[Fr], scalars: &[Fr], store: fn(&<C::Group as CurveGroup>::Affine) -> Vec<u64>) {
        let points: Vec<u64> = multiples::<C::Group>(by).iter().flat_map(store).collect();
        let plain: Vec<[u64; 4]> = scalars.iter().map(|s| s.into_bigint().0).collect();
        let expected: Fr = by.iter().zip(scalars).map(|(a, b)| *a * b).sum();
        let sum = unsafe { sum::<C>(points.as_ptr().cast(), plain.as_ptr(), by.len()) };
        assert_eq!(sum, C::Group::generator() * expected);
    }

    fn check_both(by: &[Fr], scalars: &[Fr]) {
        check::<G1>(by, scalars, stored_g1);
        check::<G2>(by, scalars, stored_g2);
    }

    #[test]
    fn sums_of_every_size() {
        for count in [1, 2, 3, 4, 5, 31, 300, 2500] {
            check_both(&random_scalars(count, 3), &random_scalars(count, 5));
        }
    }

    #[test]
    fn scalars_at_the_edges_of_their_range() {
        let z = Fr::from(Z);
        let edges = [
            Fr::ZERO,
            Fr::ONE,
            -Fr::ONE,
            -Fr::from(2u64),
            z,
            z - Fr::ONE,
            z.square(),
            z.square() - Fr::ONE,
            z.square() * z,
            z.square() * z - Fr::ONE,
            Fr::from(u64::MAX),
            Fr::from(u128::MAX),
        ];
        let scalars: Vec<Fr> = edges.iter().cycle().take(edges.len() * 9).copied().collect();
        check_both(&random_scalars(scalars.len(), 11), &scalars);
    }

    #[test]
    fn points_at_infinity_equal_points_and_opposite_points() {
        let mut by = random_scalars(600, 17);
        let mut scalars = random_scalars(600, 19);
        for i in 0..600 {
            match i % 6 {
                1 => by[i] = Fr::ZERO,
                2 => (by[i], scalars[i]) = (by[i - 2], scalars[i - 2]),
                3 => (by[i], scalars[i]) = (-by[i - 3], scalars[i - 3]),
                _ => {}
            }
        }
        check_both(&by, &scalars);
        let same = vec![Fr::from(9u64); 100];
        check_both(&same, &same);
        check_both(&[Fr::ZERO; 5], &random_scalars(5, 23));
    }
}
