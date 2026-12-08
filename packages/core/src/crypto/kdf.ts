import {
  DEFAULT_KDF_PARAMS,
  KdfParamsSchema,
  MIN_ARGON2_ITERATIONS,
  MIN_ARGON2_MEMORY_KIB,
  REQUIRED_ARGON2_PARALLELISM,
  type KdfParams,
} from "../schemas/crypto.js";
import { toBase64Url, toBufferSource, utf8ToBytes, zeroize } from "./encoding.js";
import { getSodium } from "./sodium.js";

export const HKDF_INFO_MASTER_KEY = "vaultkey:master-key:v1";
export const HKDF_INFO_AUTH_KEY = "vaultkey:auth-key:v1";
export const HKDF_INFO_RECOVERY_KEY = "vaultkey:recovery-key:v1";
export const HKDF_INFO_EXPORT_KEY = "vaultkey:export:v1";

export const ARGON2_SALT_BYTES = 16;
export const ARGON2_OUTPUT_BYTES = 64; // 512-bit IKM
export const DERIVED_KEY_BYTES = 32; // 256-bit key

export interface DerivedUserKeys {
  masterKey: Uint8Array;
  authKey: Uint8Array;
  authKeyB64: string;
}

export function validateKdfParams(params: KdfParams = DEFAULT_KDF_PARAMS): KdfParams {
  const parsed = KdfParamsSchema.parse(params);
  if (parsed.memoryKiB < MIN_ARGON2_MEMORY_KIB) {
    throw new Error(`Argon2id memoryKiB must be >= ${MIN_ARGON2_MEMORY_KIB}`);
  }
  if (parsed.iterations < MIN_ARGON2_ITERATIONS) {
    throw new Error(`Argon2id iterations must be >= ${MIN_ARGON2_ITERATIONS}`);
  }
  if (parsed.parallelism !== REQUIRED_ARGON2_PARALLELISM) {
    throw new Error(`Argon2id parallelism must be ${REQUIRED_ARGON2_PARALLELISM}`);
  }
  return parsed;
}

/**
 * Derives a 512-bit (64-byte) Input Keying Material buffer via Argon2id.
 * Caller MUST zeroize the returned buffer after use.
 */
export async function deriveArgon2idIkm(
  password: string,
  salt: Uint8Array,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<Uint8Array> {
  if (salt.byteLength !== ARGON2_SALT_BYTES) {
    throw new Error(`Argon2id salt must be ${ARGON2_SALT_BYTES} bytes, got ${salt.byteLength}`);
  }
  const params = validateKdfParams(kdfParams);
  const sodium = await getSodium();
  const pwBytes = utf8ToBytes(password);

  try {
    const ikm = sodium.crypto_pwhash(
      ARGON2_OUTPUT_BYTES,
      pwBytes,
      salt,
      params.iterations,
      params.memoryKiB * 1024,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    );
    try {
      return new Uint8Array(ikm);
    } finally {
      zeroize(ikm);
    }
  } finally {
    zeroize(pwBytes);
  }
}

/**
 * Derives key bytes using WebCrypto HKDF-SHA256 with explicit domain separation.
 */
export async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string | Uint8Array,
  lengthBytes: number = DERIVED_KEY_BYTES,
): Promise<Uint8Array> {
  if (ikm.byteLength === 0) {
    throw new Error("HKDF input keying material must not be empty");
  }
  if (!Number.isInteger(lengthBytes) || lengthBytes <= 0 || lengthBytes > 255 * 32) {
    throw new RangeError(`Invalid HKDF output length: ${lengthBytes}`);
  }

  const infoBytes = typeof info === "string" ? utf8ToBytes(info) : info;
  const ikmSource = toBufferSource(ikm);
  try {
    const baseKey = await globalThis.crypto.subtle.importKey("raw", ikmSource, "HKDF", false, [
      "deriveBits",
    ]);
    const bits = await globalThis.crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: toBufferSource(salt),
        info: toBufferSource(infoBytes),
      },
      baseKey,
      lengthBytes * 8,
    );
    return new Uint8Array(bits);
  } finally {
    zeroize(ikmSource);
  }
}

/**
 * Derives 256-bit MasterKey and 256-bit AuthKey from a Master Password + 16-byte User Salt.
 * Zeroizes the intermediate 512-bit Argon2id IKM in a finally block.
 */
export async function deriveMasterAndAuthKeys(
  masterPassword: string,
  userSalt: Uint8Array,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<DerivedUserKeys> {
  const ikm = await deriveArgon2idIkm(masterPassword, userSalt, kdfParams);
  try {
    const [masterKey, authKey] = await Promise.all([
      hkdfSha256(ikm, userSalt, HKDF_INFO_MASTER_KEY, DERIVED_KEY_BYTES),
      hkdfSha256(ikm, userSalt, HKDF_INFO_AUTH_KEY, DERIVED_KEY_BYTES),
    ]);
    return {
      masterKey,
      authKey,
      authKeyB64: toBase64Url(authKey),
    };
  } finally {
    zeroize(ikm);
  }
}

/**
 * Derives a 256-bit RecoveryWrappingKey from 128-bit Recovery Key bytes + 16-byte recoverySalt.
 */
export async function deriveRecoveryWrappingKey(
  recoveryKeyBytes: Uint8Array,
  recoverySalt: Uint8Array,
): Promise<Uint8Array> {
  if (recoveryKeyBytes.byteLength !== 16) {
    throw new Error("Recovery key must be 16 bytes (128 bits)");
  }
  if (recoverySalt.byteLength !== ARGON2_SALT_BYTES) {
    throw new Error(`Recovery salt must be ${ARGON2_SALT_BYTES} bytes`);
  }
  return hkdfSha256(recoveryKeyBytes, recoverySalt, HKDF_INFO_RECOVERY_KEY, DERIVED_KEY_BYTES);
}

/**
 * Derives a 256-bit key for encrypted `.vaultkey.json` exports via Argon2id + HKDF.
 */
export async function deriveExportKey(
  exportPassword: string,
  salt: Uint8Array,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<Uint8Array> {
  const ikm = await deriveArgon2idIkm(exportPassword, salt, kdfParams);
  try {
    return await hkdfSha256(ikm, salt, HKDF_INFO_EXPORT_KEY, DERIVED_KEY_BYTES);
  } finally {
    zeroize(ikm);
  }
}
