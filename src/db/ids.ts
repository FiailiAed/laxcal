// Copyright 1822 LACROSSE LLC
// PLAN section 7: text primary keys are 16 random bytes, base32 (RFC 4648 alphabet, lower case,
// no padding), which is 26 characters.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

export function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** A new random primary key. */
export function newId(): string {
  return base32(crypto.getRandomValues(new Uint8Array(16)));
}
