// Base58 (Bitcoin alphabet) decoder, used only to validate Solana addresses.
// Home-made (about 20 lines) instead of `bs58` / `@solana/kit` isAddress so the
// browser bundle and the Pages Function carry no runtime dependency.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAP = new Map([...ALPHABET].map((ch, i) => [ch, i] as const));

/** Decode base58 to bytes; null when a character is outside the alphabet. */
export function decodeBase58(s: string): Uint8Array | null {
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = MAP.get(ch);
    if (carry === undefined) return null;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j]! * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== "1") break;
    bytes.push(0); // each leading "1" is a leading zero byte
  }
  return Uint8Array.from(bytes.reverse());
}

/** A Solana address (wallet or mint): base58, 32-44 characters, decodes to exactly 32 bytes. */
export function isSolanaAddress(s: unknown): s is string {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return false;
  const b = decodeBase58(s);
  return b !== null && b.length === 32;
}

/** A transaction signature: base58, 64-88 characters, decodes to exactly 64 bytes. */
export function isSolanaSignature(s: unknown): s is string {
  if (typeof s !== "string" || s.length < 64 || s.length > 88) return false;
  const b = decodeBase58(s);
  return b !== null && b.length === 64;
}
