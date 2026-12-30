//! Nodes of the pool's note tree: Poseidon2 on the scalar field of BLS12-381 with three cells, four nodes at a time.

use core::array::from_fn;

use ark_bls12_381::Fr;
use ark_ff::{BigInt, Field, PrimeField};

use crate::field::{Border, Fr4, Scalar};
use crate::simd::U32x4;

const HALF_FULL: usize = 4;
const PARTIAL: usize = 56;
const ROUNDS: usize = 2 * HALF_FULL + PARTIAL;
/// Levels of nodes in the tree, each with a tag of its own.
pub const LEVELS: usize = 32;
/// The constants of the rounds, three each, then the tag of each level.
pub const CONSTANTS: usize = 3 * ROUNDS + LEVELS;

pub type Word = [u64; 4];

/// The constants come from ../../../circuits, so that they are written down once.
pub struct Hasher {
    rounds: [[Fr4; 3]; ROUNDS],
    tags: [Fr4; LEVELS],
    /// Times this, a plain number is in the form the arithmetic takes; times `out`, it is plain again.
    into: Fr4,
    out: Fr4,
}

fn words(numbers: [&Word; 4]) -> [U32x4; 8] {
    from_fn(|i| U32x4::new(from_fn(|lane| (numbers[lane][i / 2] >> (32 * (i % 2))) as u32)))
}

fn is_field_element(number: &Word) -> bool {
    BigInt(*number) < Fr::MODULUS
}

impl Hasher {
    /// None when a constant is not below the prime.
    pub fn new(constants: &[Word; CONSTANTS]) -> Option<Self> {
        if !constants.iter().all(is_field_element) {
            return None;
        }
        let border = Border::<Scalar, 9>::new();
        // A product comes out divided by 2^270, so a plain number needs 2^540 to end up as itself times 2^270.
        let into = Fr4::from_ark([Fr::from(2u64).pow([270]); 4], &border);
        let all = constants.map(|number| Fr4::from_words(&words([&number; 4])).mul(into).canonical());
        let mut one = [0; 9];
        one[0] = 1;
        Some(Self {
            rounds: from_fn(|r| from_fn(|cell| all[3 * r + cell])),
            tags: from_fn(|level| all[3 * ROUNDS + level]),
            into,
            out: Fr4::splat(&one),
        })
    }

    /// Four permutations; the second cell of each. Cells come in and stay below 2 p between rounds.
    #[inline(always)]
    fn permute(&self, mut s: [Fr4; 3]) -> Fr4 {
        #[inline(always)]
        fn fifth_power(x: Fr4) -> Fr4 {
            x.sqr().sqr().mul(x)
        }
        #[inline(always)]
        fn mix(s: &mut [Fr4; 3]) {
            let sum = s[0].add(s[1]).add(s[2]);
            *s = s.map(|cell| cell.add(sum).reduce(8));
        }
        mix(&mut s);
        for (r, constants) in self.rounds.iter().enumerate() {
            if (HALF_FULL..HALF_FULL + PARTIAL).contains(&r) {
                s[0] = fifth_power(s[0].add(constants[0]));
                let sum = s[0].add(s[1]).add(s[2]);
                s = [s[0].add(sum).reduce(8), s[1].add(sum).reduce(8), s[2].add(s[2]).add(sum).reduce(16)];
            } else {
                s = from_fn(|cell| fifth_power(s[cell].add(constants[cell])));
                mix(&mut s);
            }
        }
        s[1]
    }

    /// The parents of a row of nodes at `level`, two and two. False, and nothing done, when a node is not below the prime.
    pub fn parents(&self, level: usize, nodes: &[Word], out: &mut [Word]) -> bool {
        if !nodes.iter().all(is_field_element) {
            return false;
        }
        for (nodes, out) in nodes.chunks(8).zip(out.chunks_mut(4)) {
            let side = |right: usize| {
                let of = |lane: usize| nodes.get(2 * lane + right).unwrap_or(&nodes[right]);
                Fr4::from_words(&words(from_fn(of))).mul(self.into)
            };
            let parents = self.permute([self.tags[level], side(0), side(1)]).mul(self.out).canonical();
            let parents: [[u32; 4]; 8] = from_fn(|i| parents.word(i).lanes());
            for (lane, out) in out.iter_mut().enumerate() {
                *out = from_fn(|i| parents[2 * i][lane] as u64 | (parents[2 * i + 1][lane] as u64) << 32);
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(hex: &str) -> Word {
        let digits = format!("{hex:0>64}");
        from_fn(|i| u64::from_str_radix(&digits[48 - 16 * i..64 - 16 * i], 16).unwrap())
    }

    fn constants() -> [Word; CONSTANTS] {
        let source = include_str!("../../../circuits/src/poseidon2-constants.ts");
        let rounds = source.split("0x").skip(1).take(3 * ROUNDS).map(|rest| word(rest.split('n').next().unwrap()));
        let tags = (0..LEVELS).map(|level| {
            let label = format!("MOOR/v1/node/L{level:02}");
            word(&label.bytes().map(|byte| format!("{byte:02x}")).collect::<String>())
        });
        rounds.chain(tags).collect::<Vec<_>>().try_into().unwrap()
    }

    /// From the TypeScript hash in ../../../circuits: the root of the leaves 1 to 8 at height 3, level by level.
    #[test]
    fn hashes_as_the_circuit_does() {
        let hasher = Hasher::new(&constants()).unwrap();
        let mut nodes: Vec<Word> = (1..=8).map(|leaf| [leaf, 0, 0, 0]).collect();
        for level in 0..3 {
            let mut out = vec![[0; 4]; nodes.len() / 2];
            assert!(hasher.parents(level, &nodes, &mut out));
            nodes = out;
        }
        assert_eq!(nodes, [word("84fde557be66a212f4677689beb24b82f051ae6c6b108e378174d025aee1c55")]);
    }

    #[test]
    fn takes_the_largest_numbers_and_refuses_larger_ones() {
        let hasher = Hasher::new(&constants()).unwrap();
        let mut largest = Fr::MODULUS.0;
        largest[0] -= 1;
        let mut out = [[0; 4]; 5];
        assert!(hasher.parents(31, &[largest; 10], &mut out));
        assert!(out.iter().all(|node| *node == out[0] && is_field_element(node)));
        assert!(!hasher.parents(31, &[[1, 0, 0, 0], Fr::MODULUS.0], &mut out[..1]));
        let mut constants = constants();
        constants[5] = Fr::MODULUS.0;
        assert!(Hasher::new(&constants).is_none());
    }
}
