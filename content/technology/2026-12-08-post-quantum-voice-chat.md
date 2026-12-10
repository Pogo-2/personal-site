+++
title = "Making my voice chat app quantum-safe"
date = 2026-12-08
summary = "My end-to-end encrypted voice chat sealed every call key with X25519. Here's why that's a problem for recordings made today, and how a hybrid X25519 + ML-KEM-768 key exchange fixes it without trusting the new algorithm on its own."
tags = ["rust", "cryptography", "post-quantum", "security"]
draft = false
+++
[VoiceChat](https://github.com/Pogo-2/VoiceChat) is a group voice app I built in
Rust. The relay server forwards encrypted packets between participants and
can't read any of them. Every participant encrypts their audio with their own
*sender key*, and shares that key with each other participant by sealing it to
their public key.

Until recently, that sealing used X25519, an elliptic-curve Diffie-Hellman key
exchange. X25519 is excellent today. It is also exactly the kind of
cryptography a large quantum computer running Shor's algorithm would break.

## "Harvest now, decrypt later"

Nobody has that quantum computer yet, so why worry? Because an attacker
doesn't need one *today*. They can record encrypted traffic now, store it,
and decrypt it years later when the hardware exists. For a voice app the
recording is the whole conversation, so anything sealed with X25519 alone has
an expiry date we can't see.

## The fix: a hybrid key exchange

NIST standardised a post-quantum key encapsulation mechanism in 2024:
**ML-KEM** (FIPS 203). It's built on lattice problems that no known quantum
algorithm solves efficiently.

But ML-KEM is new, and new cryptography sometimes falls to plain classical
attacks. So instead of *replacing* X25519, the app now uses **both**:

1. An ephemeral X25519 Diffie-Hellman with the recipient's X25519 key.
2. An ML-KEM-768 encapsulation to the recipient's ML-KEM key.

The two shared secrets are hashed together, with every public value in the
exchange, into the one key that seals the sender key:

```rust
let mut h = Sha256::new();
h.update(b"voicechat/sealed-sender-key/v2/x25519+mlkem768");
h.update(mlkem_shared);
h.update(x25519_shared);
h.update(eph_x25519_pub);
h.update(recipient_x25519_pub);
h.update(mlkem_ct);
let key: [u8; 32] = h.finalize().into();
```

To recover a sender key, an attacker now has to break **both** X25519 and
ML-KEM. A quantum computer handles the first. A surprise flaw in ML-KEM would
need the second as well. This is the same idea as the "X-Wing" hybrid KEM, and
as the `X25519MLKEM768` key exchange browsers now use for TLS.

## Details that matter

- **No downgrade.** The sealed format starts with a version byte, and the
  receiver accepts *only* the hybrid version, at its exact length. An attacker
  can't strip off the post-quantum half and hope the client falls back.
- **Binding the transcript.** Hashing the public values in, not just the two
  secrets, ties the key to this exact exchange.
- **Implicit rejection.** ML-KEM decapsulation never "fails" on a tampered
  ciphertext; it returns a random key instead, so the AEAD check fails. The
  tests flip single bits in each half and check that unsealing fails both ways.
- **Pure Rust.** The ML-KEM implementation is RustCrypto's `ml-kem` crate, so
  the build still needs no C toolchain.

## What it costs

Each sealed key grows from 80 bytes to 1,169 (mostly the 1,088-byte ML-KEM
ciphertext), and each participant's public keys grow by 1,184 bytes. That's
sent once per key rotation, per participant, not per audio packet, so it's
invisible next to the audio itself.

## What's next

The QUIC connection to the relay is still protected by classical TLS. It only
carries metadata (the media is end-to-end encrypted regardless), but moving it
to `X25519MLKEM768` is the next step. After that comes signing key
distribution, where ML-DSA (FIPS 204) can sit next to Ed25519 in the same
hybrid spirit.
