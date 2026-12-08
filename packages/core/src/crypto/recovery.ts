import {
  RecoveryWrappedEnvelopeSchema,
  type AeadAlgorithm,
  type RecoveryWrappedEnvelope,
} from "../schemas/crypto.js";
import { AAD_WRAP_RECOVERY, decryptEnvelope, encryptEnvelope } from "./aead.js";
import { fromBase64Url, randomBytes, toBase64Url, zeroize } from "./encoding.js";
import { ARGON2_SALT_BYTES, deriveRecoveryWrappingKey } from "./kdf.js";

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_KEY_BYTES = 16; // 128 bits
const RECOVERY_KEY_CHARS = 26; // ceil(128 / 5) = 26

const CROCKFORD_DECODE_MAP: Record<string, number> = (() => {
  const map: Record<string, number> = {};
  for (let i = 0; i < CROCKFORD_ALPHABET.length; i++) {
    const ch = CROCKFORD_ALPHABET[i];
    if (ch) {
      map[ch] = i;
    }
  }
  map["I"] = 1;
  map["L"] = 1;
  map["O"] = 0;
  return map;
})();

/**
 * Encodes bytes into uppercase unpadded Crockford Base32.
 */
export function encodeCrockfordBase32(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return "";
  }
  let bits = 0;
  let value = 0;
  let out = "";

  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | (bytes[i] ?? 0);
    bits += 8;
    while (bits >= 5) {
      const idx = (value >>> (bits - 5)) & 0x1f;
      out += CROCKFORD_ALPHABET[idx] ?? "";
      bits -= 5;
    }
  }
  if (bits > 0) {
    const idx = (value << (5 - bits)) & 0x1f;
    out += CROCKFORD_ALPHABET[idx] ?? "";
  }
  return out;
}

/**
 * Normalizes a Crockford Base32 recovery key string:
 * strips spaces/hyphens, uppercases, maps I/L -> 1, O -> 0.
 */
export function normalizeRecoveryKeyInput(input: string): string {
  const cleaned = input.replace(/[\s-]+/g, "").toUpperCase();
  let normalized = "";
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i] ?? "";
    if (ch === "I" || ch === "L") {
      normalized += "1";
    } else if (ch === "O") {
      normalized += "0";
    } else {
      normalized += ch;
    }
  }
  return normalized;
}

/**
 * Decodes a normalized Crockford Base32 string into raw bytes.
 */
export function decodeCrockfordBase32(input: string, expectedBytes?: number): Uint8Array {
  const normalized = normalizeRecoveryKeyInput(input);
  if (normalized.length === 0) {
    throw new Error("Recovery key cannot be empty");
  }
  if (expectedBytes !== undefined) {
    const expectedChars = Math.ceil((expectedBytes * 8) / 5);
    if (normalized.length !== expectedChars) {
      throw new Error(
        `Invalid recovery key length: expected ${expectedChars} characters, got ${normalized.length}`,
      );
    }
  }

  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i] ?? "";
    const decoded = CROCKFORD_DECODE_MAP[ch];
    if (decoded === undefined) {
      throw new Error(`Invalid Crockford Base32 character: "${ch}"`);
    }
    value = (value << 5) | decoded;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  // Remaining trailing bits (128 bits = 26 * 5 = 130 bits => 2 unused bits) must be 0
  if (bits > 0) {
    const mask = (1 << bits) - 1;
    if ((value & mask) !== 0) {
      throw new Error("Invalid recovery key checksum/padding bits");
    }
  }

  const result = new Uint8Array(out);
  if (expectedBytes !== undefined && result.byteLength !== expectedBytes) {
    throw new Error(
      `Decoded recovery key byte length mismatch: expected ${expectedBytes}, got ${result.byteLength}`,
    );
  }
  return result;
}

/**
 * Formats 16-byte recovery key into XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX (26 chars).
 */
export function formatRecoveryKey(rawKeyBytes: Uint8Array): string {
  if (rawKeyBytes.byteLength !== RECOVERY_KEY_BYTES) {
    throw new Error(`Recovery key must be ${RECOVERY_KEY_BYTES} bytes`);
  }
  const encoded = encodeCrockfordBase32(rawKeyBytes);
  if (encoded.length !== RECOVERY_KEY_CHARS) {
    throw new Error("Unexpected recovery key encoded length");
  }
  return encoded.match(/.{1,4}/g)?.join("-") ?? encoded;
}

export function parseRecoveryKey(formatted: string): Uint8Array {
  return decodeCrockfordBase32(formatted, RECOVERY_KEY_BYTES);
}

export function generateRecoveryKey(): { bytes: Uint8Array; formatted: string } {
  const bytes = randomBytes(RECOVERY_KEY_BYTES);
  const formatted = formatRecoveryKey(bytes);
  return { bytes, formatted };
}

export async function wrapVaultKeyWithRecovery(
  vaultKey: Uint8Array,
  recoveryKeyBytes: Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<RecoveryWrappedEnvelope> {
  const recoverySalt = randomBytes(ARGON2_SALT_BYTES);
  const wrappingKey = await deriveRecoveryWrappingKey(recoveryKeyBytes, recoverySalt);
  try {
    const envelope = await encryptEnvelope(vaultKey, wrappingKey, AAD_WRAP_RECOVERY, alg);
    return {
      ...envelope,
      kdf: "hkdf-sha256",
      recoverySalt: toBase64Url(recoverySalt),
    };
  } finally {
    zeroize(wrappingKey);
  }
}

export async function unwrapVaultKeyWithRecovery(
  wrapped: RecoveryWrappedEnvelope,
  recoveryKeyInput: string | Uint8Array,
): Promise<Uint8Array> {
  const parsed = RecoveryWrappedEnvelopeSchema.parse(wrapped);
  const recoverySalt = fromBase64Url(parsed.recoverySalt);
  const ownedRecoveryBytes =
    typeof recoveryKeyInput === "string" ? parseRecoveryKey(recoveryKeyInput) : null;
  const recoveryBytes =
    ownedRecoveryBytes ??
    (recoveryKeyInput instanceof Uint8Array ? recoveryKeyInput : new Uint8Array(0));

  const wrappingKey = await deriveRecoveryWrappingKey(recoveryBytes, recoverySalt);
  try {
    return await decryptEnvelope(parsed, wrappingKey, AAD_WRAP_RECOVERY);
  } finally {
    zeroize(wrappingKey, ownedRecoveryBytes);
  }
}
