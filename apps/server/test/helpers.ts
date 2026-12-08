import { PrismaClient } from "@prisma/client";
import {
  DEFAULT_KDF_PARAMS,
  aadFolder,
  aadItem,
  aadTag,
  aadVault,
  deriveMasterAndAuthKeys,
  encryptJsonWireRecord,
  generateRecoveryKey,
  generateSalt,
  generateUserKeypair,
  generateVaultKey,
  toBase64Url,
  wrapPrivateKey,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
  type Folder,
  type Tag,
  type VaultItem,
  type VaultMetadata,
} from "@vaultkey/core";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { buildApp, type BuiltApp } from "../src/app.js";
import { loadConfig, type ServerConfig } from "../src/config.js";
import { createLogger } from "../src/middleware/logger.js";

export const TEST_DATABASE_URL =
  process.env["TEST_DATABASE_URL"] ??
  "postgresql://vaultkey:vaultkey_dev_password@localhost:5432/vaultkey_test?schema=public";

export function createTestConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const base = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    DIRECT_URL: TEST_DATABASE_URL,
    HIBP_MODE: "mock",
    FAVICON_MODE: "mock",
    EMAIL_MODE: "mock",
    RATE_LIMIT_MAX: "1000",
    AUTH_RATE_LIMIT_MAX: "1000",
  });
  return { ...base, ...overrides };
}

export async function resetTestDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      audit_events,
      attachments,
      sync_tombstones,
      item_versions,
      items,
      tags,
      folders,
      vault_members,
      vaults,
      refresh_tokens,
      sessions,
      webauthn_credentials,
      auth_challenges,
      auth,
      user_keys,
      users
    RESTART IDENTITY CASCADE;
  `);
}

export async function createTestHarness(overrides: Partial<ServerConfig> = {}): Promise<{
  built: BuiltApp;
  prisma: PrismaClient;
  logs: string[];
}> {
  const config = createTestConfig(overrides);
  const prisma = new PrismaClient({
    datasources: { db: { url: config.databaseUrl } },
  });
  await resetTestDatabase(prisma);

  const logs: string[] = [];
  const logStream = new Writable({
    write(chunk, _encoding, callback) {
      logs.push(chunk.toString("utf8"));
      callback();
    },
  });
  const logger = createLogger(logStream, "info");

  const built = await buildApp({
    config,
    prisma,
    logger,
  });

  return { built, prisma, logs };
}

export interface TestClientCrypto {
  email: string;
  masterPassword: string;
  salt: Uint8Array;
  saltB64: string;
  authKeyB64: string;
  masterKey: Uint8Array;
  vaultKey: Uint8Array;
  personalVaultId: string;
  registerPayload: {
    email: string;
    locale: "en";
    authKey: string;
    kdfParams: typeof DEFAULT_KDF_PARAMS;
    salt: string;
    wrappedVaultKey: string;
    wrappedVaultKeyByRecovery: string;
    publicKey: string;
    wrappedPrivateKey: string;
    personalVault: {
      id: string;
      encryptedName: string;
      nonce: string;
    };
    device: {
      deviceName: string;
      deviceType: "web";
      platform: string;
    };
  };
}

export async function createClientIdentity(
  email: string,
  masterPassword: string,
): Promise<TestClientCrypto> {
  const salt = generateSalt();
  const saltB64 = toBase64Url(salt);
  const derived = await deriveMasterAndAuthKeys(masterPassword, salt, DEFAULT_KDF_PARAMS);
  const vaultKey = generateVaultKey();
  const keypair = await generateUserKeypair();
  const recovery = generateRecoveryKey();
  const personalVaultId = randomUUID();
  const nowIso = new Date().toISOString();

  const wrappedVaultKey = await wrapVaultKey(vaultKey, derived.masterKey);
  const wrappedVaultKeyByRecovery = await wrapVaultKeyWithRecovery(vaultKey, recovery.bytes);
  const wrappedPrivateKey = await wrapPrivateKey(keypair.privateKey, vaultKey);

  const vaultMeta: VaultMetadata = {
    id: personalVaultId,
    type: "personal",
    name: "Personal Vault",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const encryptedVault = await encryptJsonWireRecord(
    vaultMeta,
    vaultKey,
    aadVault(personalVaultId),
  );

  zeroize(keypair.privateKey, recovery.bytes, derived.authKey);

  return {
    email,
    masterPassword,
    salt,
    saltB64,
    authKeyB64: derived.authKeyB64,
    masterKey: derived.masterKey,
    vaultKey,
    personalVaultId,
    registerPayload: {
      email,
      locale: "en",
      authKey: derived.authKeyB64,
      kdfParams: DEFAULT_KDF_PARAMS,
      salt: saltB64,
      wrappedVaultKey: JSON.stringify(wrappedVaultKey),
      wrappedVaultKeyByRecovery: JSON.stringify(wrappedVaultKeyByRecovery),
      publicKey: keypair.publicKeyB64,
      wrappedPrivateKey: JSON.stringify(wrappedPrivateKey),
      personalVault: {
        id: personalVaultId,
        encryptedName: encryptedVault.encryptedBlob,
        nonce: encryptedVault.nonce,
      },
      device: {
        deviceName: "Vitest Browser",
        deviceType: "web",
        platform: "windows",
      },
    },
  };
}

export function extractCookies(
  setCookieHeader: string | string[] | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!setCookieHeader) return result;
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of arr) {
    const firstPart = raw.split(";")[0] ?? "";
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const value = firstPart.slice(eqIdx + 1).trim();
      result[name] = decodeURIComponent(value);
    }
  }
  return result;
}

export async function makeEncryptedItemPayload(
  vaultId: string,
  vaultKey: Uint8Array,
  overrides: Partial<Extract<VaultItem, { type: "login" }>> = {},
) {
  const id = overrides.id ?? randomUUID();
  const nowIso = new Date().toISOString();
  const item: VaultItem = {
    id,
    vaultId,
    folderId: overrides.folderId ?? null,
    tagIds: overrides.tagIds ?? [],
    type: "login",
    name: overrides.name ?? "Synthetic Secret Item",
    favorite: overrides.favorite ?? false,
    note: overrides.note ?? "Confidential test note",
    customFields: overrides.customFields ?? [],
    username: overrides.username ?? "alice.synthetic",
    password: overrides.password ?? "SuperSecretPass#2026",
    urls: overrides.urls ?? ["https://secret.example.invalid"],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const wire = await encryptJsonWireRecord(item, vaultKey, aadItem(vaultId, id, "login"));
  return {
    id,
    folderId: item.folderId,
    type: item.type,
    encryptedBlob: wire.encryptedBlob,
    nonce: wire.nonce,
    plaintext: item,
  };
}

export async function makeEncryptedFolderPayload(
  vaultId: string,
  vaultKey: Uint8Array,
  name: string,
  id: string = randomUUID(),
) {
  const nowIso = new Date().toISOString();
  const folder: Folder = {
    id,
    vaultId,
    parentId: null,
    name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const wire = await encryptJsonWireRecord(folder, vaultKey, aadFolder(vaultId, id));
  return {
    id,
    parentId: null,
    encryptedName: wire.encryptedBlob,
    nonce: wire.nonce,
    plaintext: folder,
  };
}

export async function makeEncryptedTagPayload(
  vaultId: string,
  vaultKey: Uint8Array,
  name: string,
  id: string = randomUUID(),
) {
  const nowIso = new Date().toISOString();
  const tag: Tag = {
    id,
    vaultId,
    name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const wire = await encryptJsonWireRecord(tag, vaultKey, aadTag(vaultId, id));
  return {
    id,
    encryptedName: wire.encryptedBlob,
    nonce: wire.nonce,
    plaintext: tag,
  };
}
