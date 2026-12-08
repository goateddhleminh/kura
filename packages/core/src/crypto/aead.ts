import {
  EncryptedEnvelopeSchema,
  WireEncryptedRecordSchema,
  type AeadAlgorithm,
  type EncryptedEnvelope,
  type WireEncryptedRecord,
} from "../schemas/crypto.js";
import type { ItemType } from "../schemas/items.js";
import {
  bytesToUtf8,
  fromBase64Url,
  randomBytes,
  toBase64Url,
  toBufferSource,
  utf8ToBytes,
  zeroize,
} from "./encoding.js";
import { getSodium } from "./sodium.js";

export const AEAD_KEY_BYTES = 32;
export const XCHACHA20_NONCE_BYTES = 24;
export const AES_GCM_NONCE_BYTES = 12;

export const AAD_WRAP_MASTER = "vaultkey:wrap:v1:master";
export const AAD_WRAP_RECOVERY = "vaultkey:wrap:v1:recovery";
export const AAD_PRIVATE_KEY = "vaultkey:private-key:v1";
export const AAD_EXPORT = "vaultkey:export:v1";

export function aadItem(vaultId: string, itemId: string, itemType: ItemType): string {
  return `vaultkey:item:v1:${vaultId}:${itemId}:${itemType}`;
}

export function aadFolder(vaultId: string, folderId: string): string {
  return `vaultkey:folder:v1:${vaultId}:${folderId}`;
}

export function aadTag(vaultId: string, tagId: string): string {
  return `vaultkey:tag:v1:${vaultId}:${tagId}`;
}

export function aadVault(vaultId: string): string {
  return `vaultkey:vault:v1:${vaultId}`;
}

function resolveAad(aad: string | Uint8Array): Uint8Array {
  return typeof aad === "string" ? utf8ToBytes(aad) : aad;
}

function assertKeyLength(key: Uint8Array): void {
  if (key.byteLength !== AEAD_KEY_BYTES) {
    throw new Error(`AEAD key must be ${AEAD_KEY_BYTES} bytes, got ${key.byteLength}`);
  }
}

export async function encryptEnvelope(
  plaintext: Uint8Array,
  key: Uint8Array,
  aad: string | Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<EncryptedEnvelope> {
  assertKeyLength(key);
  const aadBytes = resolveAad(aad);

  if (alg === "xchacha20poly1305") {
    const sodium = await getSodium();
    const nonce = randomBytes(XCHACHA20_NONCE_BYTES);
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      plaintext,
      aadBytes,
      null,
      nonce,
      key,
    );
    return {
      v: 1,
      alg,
      nonce: toBase64Url(nonce),
      ciphertext: toBase64Url(ciphertext),
    };
  }

  const nonce = randomBytes(AES_GCM_NONCE_BYTES);
  const keySource = toBufferSource(key);
  try {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      "raw",
      keySource,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const encrypted = await globalThis.crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: toBufferSource(nonce),
        additionalData: toBufferSource(aadBytes),
        tagLength: 128,
      },
      cryptoKey,
      toBufferSource(plaintext),
    );
    return {
      v: 1,
      alg,
      nonce: toBase64Url(nonce),
      ciphertext: toBase64Url(new Uint8Array(encrypted)),
    };
  } finally {
    zeroize(keySource);
  }
}

export async function decryptEnvelope(
  envelope: EncryptedEnvelope,
  key: Uint8Array,
  aad: string | Uint8Array,
): Promise<Uint8Array> {
  assertKeyLength(key);
  const parsed = EncryptedEnvelopeSchema.parse(envelope);
  const nonce = fromBase64Url(parsed.nonce);
  const ciphertext = fromBase64Url(parsed.ciphertext);
  const aadBytes = resolveAad(aad);

  if (parsed.alg === "xchacha20poly1305") {
    if (nonce.byteLength !== XCHACHA20_NONCE_BYTES) {
      throw new Error(
        `XChaCha20-Poly1305 nonce must be ${XCHACHA20_NONCE_BYTES} bytes, got ${nonce.byteLength}`,
      );
    }
    const sodium = await getSodium();
    let plaintext: Uint8Array | null = null;
    try {
      plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        ciphertext,
        aadBytes,
        nonce,
        key,
      );
      return new Uint8Array(plaintext);
    } catch {
      throw new Error("Decryption failed: authentication tag or AAD mismatch");
    } finally {
      zeroize(plaintext);
    }
  }

  if (nonce.byteLength !== AES_GCM_NONCE_BYTES) {
    throw new Error(
      `AES-256-GCM nonce must be ${AES_GCM_NONCE_BYTES} bytes, got ${nonce.byteLength}`,
    );
  }
  const keySource = toBufferSource(key);
  try {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      "raw",
      keySource,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );
    const decrypted = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toBufferSource(nonce),
        additionalData: toBufferSource(aadBytes),
        tagLength: 128,
      },
      cryptoKey,
      toBufferSource(ciphertext),
    );
    return new Uint8Array(decrypted);
  } catch {
    throw new Error("Decryption failed: authentication tag or AAD mismatch");
  } finally {
    zeroize(keySource);
  }
}

export async function encryptJsonEnvelope<T>(
  data: T,
  key: Uint8Array,
  aad: string | Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<EncryptedEnvelope> {
  const plaintext = utf8ToBytes(JSON.stringify(data));
  try {
    return await encryptEnvelope(plaintext, key, aad, alg);
  } finally {
    zeroize(plaintext);
  }
}

export async function decryptJsonEnvelope<T>(
  envelope: EncryptedEnvelope,
  key: Uint8Array,
  aad: string | Uint8Array,
): Promise<T> {
  const plaintext = await decryptEnvelope(envelope, key, aad);
  try {
    return JSON.parse(bytesToUtf8(plaintext)) as T;
  } finally {
    zeroize(plaintext);
  }
}

export function envelopeToWireRecord(envelope: EncryptedEnvelope): WireEncryptedRecord {
  const parsed = EncryptedEnvelopeSchema.parse(envelope);
  return {
    encryptedBlob: `v1:${parsed.ciphertext}`,
    nonce: `${parsed.alg}:${parsed.nonce}`,
  };
}

export function wireRecordToEnvelope(record: WireEncryptedRecord): EncryptedEnvelope {
  const parsed = WireEncryptedRecordSchema.parse(record);
  const colonNonceIdx = parsed.nonce.indexOf(":");
  const alg = parsed.nonce.slice(0, colonNonceIdx) as AeadAlgorithm;
  const nonce = parsed.nonce.slice(colonNonceIdx + 1);
  const ciphertext = parsed.encryptedBlob.slice(3); // strip "v1:"
  return EncryptedEnvelopeSchema.parse({
    v: 1,
    alg,
    nonce,
    ciphertext,
  });
}

export async function encryptWireRecord(
  plaintext: Uint8Array,
  key: Uint8Array,
  aad: string | Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<WireEncryptedRecord> {
  const envelope = await encryptEnvelope(plaintext, key, aad, alg);
  return envelopeToWireRecord(envelope);
}

export async function decryptWireRecord(
  record: WireEncryptedRecord,
  key: Uint8Array,
  aad: string | Uint8Array,
): Promise<Uint8Array> {
  const envelope = wireRecordToEnvelope(record);
  return decryptEnvelope(envelope, key, aad);
}

export async function encryptJsonWireRecord<T>(
  data: T,
  key: Uint8Array,
  aad: string | Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<WireEncryptedRecord> {
  const envelope = await encryptJsonEnvelope(data, key, aad, alg);
  return envelopeToWireRecord(envelope);
}

export async function decryptJsonWireRecord<T>(
  record: WireEncryptedRecord,
  key: Uint8Array,
  aad: string | Uint8Array,
): Promise<T> {
  const envelope = wireRecordToEnvelope(record);
  return decryptJsonEnvelope<T>(envelope, key, aad);
}
