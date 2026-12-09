import type {
  AeadAlgorithm,
  EncryptedEnvelope,
  ItemType,
  KdfParams,
  PasswordGeneratorOptions,
  SyncUserKeys,
  SyncVault,
} from "@vaultkey/core";
import type { Locale } from "../i18n/I18nProvider.js";
import type { ThemeMode } from "../theme/ThemeProvider.js";

export type ClientType = "web" | "desktop";

export interface UserSettings {
  autoLockMinutes: number; // default 5, 0 = never
  clipboardClearSeconds: number; // default 30
  theme: ThemeMode;
  locale: Locale;
  sidebarWidth?: number;
  listWidth?: number;
  defaultGeneratorOptions: PasswordGeneratorOptions;
  screenCaptureProtection: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  autoLockMinutes: 5,
  clipboardClearSeconds: 30,
  theme: "dark",
  locale: "en",
  defaultGeneratorOptions: {
    mode: "random",
    length: 20,
    uppercase: true,
    lowercase: true,
    digits: true,
    symbols: true,
    excludeAmbiguous: false,
  },
  screenCaptureProtection: false,
};

export interface CachedUserAccountMeta {
  userId: string;
  email: string;
  locale: Locale;
  personalVaultId: string;
  keys: SyncUserKeys;
  vault?: SyncVault;
  updatedAt: string;
}

export type CachedEntityKind = "item" | "folder" | "tag";

export interface EncryptedCachedEntity {
  id: string;
  vaultId: string;
  entityKind: CachedEntityKind;
  itemType?: ItemType;
  folderId?: string | null;
  parentId?: string | null;
  encryptedBlob: string; // v1:<b64> or serialized EncryptedEnvelope
  nonce: string; // <alg>:<b64>
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export interface EncryptedPendingMutation {
  mutationId: string;
  vaultId: string;
  entityKind: CachedEntityKind;
  entityId: string;
  op: "create" | "update" | "delete";
  baseRevision: number;
  permanent?: boolean;
  /**
   * Encrypted JSON payload of the pending entity (or null for delete).
   * Encrypted client-side with VaultKey so ZERO plaintext is persisted in offline storage.
   */
  encryptedPayload: EncryptedEnvelope | null;
  queuedAt: string;
}

export interface ClipboardStatus {
  active: boolean;
  remainingSeconds: number;
  digest: string | null;
}

export interface ClipboardAdapter {
  copySecret(text: string, timeoutSeconds: number): Promise<void>;
  clearIfUnchanged(expectedDigest?: string): Promise<boolean>;
  getStatus(): ClipboardStatus;
  subscribe(listener: (status: ClipboardStatus) => void): () => void;
}

export interface EncryptedStorageAdapter {
  saveAccountMeta(meta: CachedUserAccountMeta): Promise<void>;
  loadAccountMeta(): Promise<CachedUserAccountMeta | null>;
  saveEntity(entity: EncryptedCachedEntity): Promise<void>;
  saveEntities(entities: EncryptedCachedEntity[]): Promise<void>;
  loadEntities(vaultId: string): Promise<EncryptedCachedEntity[]>;
  deleteEntity(vaultId: string, entityKind: CachedEntityKind, id: string): Promise<void>;
  savePendingMutation(mutation: EncryptedPendingMutation): Promise<void>;
  loadPendingMutations(vaultId: string): Promise<EncryptedPendingMutation[]>;
  removePendingMutation(mutationId: string): Promise<void>;
  replacePendingMutations(vaultId: string, mutations: EncryptedPendingMutation[]): Promise<void>;
  saveMetadata<T>(key: string, value: T): Promise<void>;
  loadMetadata<T>(key: string): Promise<T | null>;
  clearVaultData(): Promise<void>;
  clearAll(): Promise<void>;
}

export interface BiometricsAdapter {
  isAvailable(): Promise<boolean>;
  isEnabled(): Promise<boolean>;
  requiresMasterPasswordOnLaunch(): Promise<boolean>;
  enable(vaultKey: Uint8Array): Promise<void>;
  disable(): Promise<void>;
  unlock(): Promise<Uint8Array | null>;
}

export interface ScreenCaptureProtectionAdapter {
  isSupported(): boolean;
  isEnabled(): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
}

export interface FaviconAdapter {
  getCachedFaviconUrl?(domain: string): string | null;
  fetchFaviconUrl(domain: string): Promise<string | null>;
  revokeAll(): void;
}

export interface WebAuthnAdapter {
  isSupported(): boolean;
  createCredential(options: Record<string, unknown>): Promise<Record<string, unknown>>;
  getAssertion(options: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface PlatformAdapter {
  readonly clientType: ClientType;
  readonly deviceName: string;
  readonly platformName: string;
  readonly defaultAeadAlgorithm?: AeadAlgorithm;
  readonly defaultKdfParams?: KdfParams;
  readonly clipboard: ClipboardAdapter;
  readonly storage: EncryptedStorageAdapter;
  readonly favicon: FaviconAdapter;
  readonly biometrics?: BiometricsAdapter;
  readonly screenCaptureProtection?: ScreenCaptureProtectionAdapter;
  readonly webauthn?: WebAuthnAdapter;
  onSystemLock?(listener: () => void): () => void;
}

export async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
