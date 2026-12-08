import {
  DEFAULT_KDF_PARAMS,
  type AeadAlgorithm,
  type EncryptedEnvelope,
  type KdfParams,
} from "../schemas/crypto.js";
import {
  AAD_PRIVATE_KEY,
  AAD_WRAP_MASTER,
  AEAD_KEY_BYTES,
  decryptEnvelope,
  encryptEnvelope,
} from "./aead.js";
import { randomBytes, toBase64Url, zeroize } from "./encoding.js";
import { ARGON2_SALT_BYTES, deriveMasterAndAuthKeys, validateKdfParams } from "./kdf.js";
import { getSodium } from "./sodium.js";

export function generateSalt(): Uint8Array {
  return randomBytes(ARGON2_SALT_BYTES);
}

export function generateVaultKey(): Uint8Array {
  return randomBytes(AEAD_KEY_BYTES);
}

export interface GeneratedUserKeypair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  publicKeyB64: string;
}

/**
 * Generates an X25519 keypair for V3 vault sharing readiness.
 */
export async function generateUserKeypair(): Promise<GeneratedUserKeypair> {
  const sodium = await getSodium();
  const kp = sodium.crypto_box_keypair();
  try {
    const publicKey = new Uint8Array(kp.publicKey);
    const privateKey = new Uint8Array(kp.privateKey);
    return {
      publicKey,
      privateKey,
      publicKeyB64: toBase64Url(publicKey),
    };
  } finally {
    zeroize(kp.privateKey, kp.publicKey);
  }
}

export async function wrapVaultKey(
  vaultKey: Uint8Array,
  masterKey: Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<EncryptedEnvelope> {
  return encryptEnvelope(vaultKey, masterKey, AAD_WRAP_MASTER, alg);
}

export async function unwrapVaultKey(
  wrappedVaultKey: EncryptedEnvelope,
  masterKey: Uint8Array,
): Promise<Uint8Array> {
  return decryptEnvelope(wrappedVaultKey, masterKey, AAD_WRAP_MASTER);
}

export async function wrapPrivateKey(
  privateKey: Uint8Array,
  vaultKey: Uint8Array,
  alg: AeadAlgorithm = "xchacha20poly1305",
): Promise<EncryptedEnvelope> {
  return encryptEnvelope(privateKey, vaultKey, AAD_PRIVATE_KEY, alg);
}

export async function unwrapPrivateKey(
  wrappedPrivateKey: EncryptedEnvelope,
  vaultKey: Uint8Array,
): Promise<Uint8Array> {
  return decryptEnvelope(wrappedPrivateKey, vaultKey, AAD_PRIVATE_KEY);
}

export interface PasswordChangeRewrapInput {
  currentMasterPassword: string;
  currentSalt: Uint8Array;
  currentKdfParams?: KdfParams;
  currentWrappedVaultKey: EncryptedEnvelope;
  newMasterPassword: string;
  newKdfParams?: KdfParams;
  alg?: AeadAlgorithm;
}

export interface PasswordChangeRewrapResult {
  oldAuthKeyB64: string;
  newAuthKeyB64: string;
  newKdfParams: KdfParams;
  newSalt: Uint8Array;
  newSaltB64: string;
  newWrappedVaultKey: EncryptedEnvelope;
}

/**
 * Changes the master password by verifying and unwrapping the existing VaultKey,
 * deriving a new MasterKey + AuthKey with a fresh salt, and re-wrapping only the VaultKey.
 * Zero vault items are re-encrypted.
 */
export async function rewrapVaultKeyForPasswordChange(
  input: PasswordChangeRewrapInput,
): Promise<PasswordChangeRewrapResult> {
  const currentKdf = validateKdfParams(input.currentKdfParams ?? DEFAULT_KDF_PARAMS);
  const newKdf = validateKdfParams(input.newKdfParams ?? currentKdf);
  const alg = input.alg ?? input.currentWrappedVaultKey.alg;

  const oldKeys = await deriveMasterAndAuthKeys(
    input.currentMasterPassword,
    input.currentSalt,
    currentKdf,
  );
  let vaultKey: Uint8Array | null = null;
  let newKeys: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;

  try {
    vaultKey = await unwrapVaultKey(input.currentWrappedVaultKey, oldKeys.masterKey);
    const newSalt = generateSalt();
    newKeys = await deriveMasterAndAuthKeys(input.newMasterPassword, newSalt, newKdf);
    const newWrappedVaultKey = await wrapVaultKey(vaultKey, newKeys.masterKey, alg);

    return {
      oldAuthKeyB64: oldKeys.authKeyB64,
      newAuthKeyB64: newKeys.authKeyB64,
      newKdfParams: newKdf,
      newSalt,
      newSaltB64: toBase64Url(newSalt),
      newWrappedVaultKey,
    };
  } finally {
    zeroize(oldKeys.masterKey, oldKeys.authKey, vaultKey, newKeys?.masterKey, newKeys?.authKey);
  }
}
