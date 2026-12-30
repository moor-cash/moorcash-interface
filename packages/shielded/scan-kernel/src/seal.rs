//! Whether an output of the pool opens with a key: the key derivations and the tag check of ../../src/encryption.ts.

use blake2b_simd::Params;
use chacha20poly1305::aead::{AeadInPlace, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce, Tag};

const KEY_BYTES: usize = 32;
const TAG_BYTES: usize = 16;
/// The point a sender publishes, the note and what the sender keeps for themself, the last two with their tags.
const NOTE_BYTES: usize = 188;
const SENT_BYTES: usize = 96;
const NOTE_AT: usize = KEY_BYTES;
const SENT_AT: usize = NOTE_AT + NOTE_BYTES + TAG_BYTES;
pub const CIPHERTEXT_BYTES: usize = SENT_AT + SENT_BYTES + TAG_BYTES;

/// An output as the kernel takes it: its commitment (32 bytes, little-endian), then its ciphertext.
pub const OUTPUT_BYTES: usize = 32 + CIPHERTEXT_BYTES;

fn derived(label: &[u8; 16], parts: [&[u8]; 3]) -> Key {
    let mut state = Params::new().hash_length(KEY_BYTES).personal(label).to_state();
    for part in parts {
        state.update(part);
    }
    *Key::from_slice(state.finalize().as_bytes())
}

fn opens<const N: usize>(key: &Key, sealed: &[u8]) -> bool {
    let (text, tag) = sealed.split_at(N);
    let mut text: [u8; N] = text.try_into().unwrap();
    ChaCha20Poly1305::new(key).decrypt_in_place_detached(&Nonce::default(), &[], &mut text, Tag::from_slice(tag)).is_ok()
}

/// The point the sender published.
pub fn published(output: &[u8]) -> &[u8] {
    &output[32..32 + KEY_BYTES]
}

/// What a note opens with, from the point the sender published and the one both sides share.
pub fn note_key(shared: &[u8], published: &[u8]) -> Key {
    derived(b"MOOR_v1_NoteKDF_", [shared, published, &[]])
}

/// Whether the note opens for its recipient, who shares the encoded point `shared` with the sender.
pub fn opens_for_recipient(output: &[u8], shared: &[u8]) -> bool {
    let key = note_key(shared, published(output));
    opens::<NOTE_BYTES>(&key, &output[32 + NOTE_AT..32 + SENT_AT])
}

/// Whether the sender's own part opens with the outgoing viewing key.
pub fn opens_for_sender(output: &[u8], outgoing: &[u8]) -> bool {
    let key = derived(b"MOOR_v1_OutKey__", [outgoing, &output[..32], published(output)]);
    opens::<SENT_BYTES>(&key, &output[32 + SENT_AT..])
}
