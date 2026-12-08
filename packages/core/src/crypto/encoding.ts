import { getSodiumSyncIfReady } from "./sodium.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export function utf8ToBytes(value: string): Uint8Array {
  return textEncoder.encode(value);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function randomBytes(length: number): Uint8Array {
  if (!Number.isInteger(length) || length < 0) {
    throw new RangeError(`Invalid random byte length: ${length}`);
  }
  const out = new Uint8Array(length);
  if (length > 0) {
    globalThis.crypto.getRandomValues(out);
  }
  return out;
}

/**
 * Zeroizes sensitive Uint8Array buffers in-place.
 * Uses libsodium.memzero when initialized and always performs Uint8Array.fill(0).
 */
export function zeroize(...buffers: Array<Uint8Array | null | undefined>): void {
  const sodium = getSodiumSyncIfReady();
  for (const buf of buffers) {
    if (!buf || buf.byteLength === 0) {
      continue;
    }
    buf.fill(0);
    if (sodium) {
      try {
        sodium.memzero(buf);
      } catch {
        // Fallback fill(0) already completed above
      }
    }
  }
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64_LOOKUP = (() => {
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    table[B64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

/**
 * Encodes bytes as unpadded RFC 4648 base64url.
 */
export function toBase64Url(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;

    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHABET[(triplet >> 18) & 0x3f] ?? "";
    out += B64_ALPHABET[(triplet >> 12) & 0x3f] ?? "";
    if (hasB1) {
      out += B64_ALPHABET[(triplet >> 6) & 0x3f] ?? "";
    }
    if (hasB2) {
      out += B64_ALPHABET[triplet & 0x3f] ?? "";
    }
  }
  return out;
}

/**
 * Decodes strict unpadded RFC 4648 base64url into a Uint8Array.
 */
export function fromBase64Url(input: string): Uint8Array {
  if (input.length === 0) {
    return new Uint8Array(0);
  }
  if (input.length % 4 === 1) {
    throw new Error("Invalid base64url string length");
  }

  const outLen = Math.floor((input.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < input.length; i += 4) {
    const c0 = input.charCodeAt(i);
    const c1 = input.charCodeAt(i + 1);
    const hasC2 = i + 2 < input.length;
    const hasC3 = i + 3 < input.length;
    const c2 = hasC2 ? input.charCodeAt(i + 2) : 65; // 'A' -> 0
    const c3 = hasC3 ? input.charCodeAt(i + 3) : 65;

    const v0 = c0 < 256 ? (B64_LOOKUP[c0] ?? -1) : -1;
    const v1 = c1 < 256 ? (B64_LOOKUP[c1] ?? -1) : -1;
    const v2 = c2 < 256 ? (B64_LOOKUP[c2] ?? -1) : -1;
    const v3 = c3 < 256 ? (B64_LOOKUP[c3] ?? -1) : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error("Invalid base64url character");
    }

    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIdx++] = (triplet >> 16) & 0xff;
    if (hasC2) {
      out[outIdx++] = (triplet >> 8) & 0xff;
    }
    if (hasC3) {
      out[outIdx++] = triplet & 0xff;
    }
  }

  return out;
}

/**
 * Ensures an isolated ArrayBuffer slice suitable for WebCrypto SubtleCrypto calls.
 */
export function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", toBufferSource(data));
  return new Uint8Array(digest);
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
