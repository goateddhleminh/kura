import {
  aadFolder,
  aadItem,
  aadTag,
  createEmptyVaultState,
  decryptJsonEnvelope,
  decryptJsonWireRecord,
  encryptJsonEnvelope,
  encryptJsonWireRecord,
  reconcileSyncPull,
  resolveFolderPushConflict,
  resolveItemPushConflict,
  resolveTagPushConflict,
  zeroize,
  type AuthSuccessResponse,
  type ChangePasswordRequest,
  type CreateFolderRequest,
  type CreateItemRequest,
  type CreateTagRequest,
  type DeleteAccountRequest,
  type Folder,
  type LocalFolderRecord,
  type LocalItemRecord,
  type LocalTagRecord,
  type LocalVaultState,
  type LoginRequest,
  type LoginResponse,
  type PendingFolderMutation,
  type PendingItemMutation,
  type PendingMutation,
  type PendingTagMutation,
  type PreloginResponse,
  type RegisterRequest,
  type SyncEntityFolder,
  type SyncEntityItem,
  type SyncEntityTag,
  type SyncUserKeys,
  type Tag,
  type VaultItem,
} from "@vaultkey/core";
import {
  DEFAULT_USER_SETTINGS,
  type CachedUserAccountMeta,
  type ClipboardStatus,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type DecryptedItemVersion,
  type DecryptedTagEntry,
  type EncryptedCachedEntity,
  type EncryptedPendingMutation,
  type UserSettings,
} from "@vaultkey/ui";
import { useEffect, useState } from "react";
import type { DesktopPlatformAdapter } from "../adapters/DesktopPlatformAdapter.js";
import { DesktopApiError, type DesktopApiClient } from "../api/desktopClient.js";

export type DesktopAuthScreenState = "loading" | "unauthenticated" | "locked" | "unlocked";

export interface DesktopVaultSnapshot {
  authState: DesktopAuthScreenState;
  accountMeta: CachedUserAccountMeta | null;
  items: DecryptedItemEntry[];
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  settings: UserSettings;
  isOnline: boolean;
  isSyncing: boolean;
  pendingMutationsCount: number;
  clipboardStatus: ClipboardStatus;
  biometricsAvailable: boolean;
  biometricsEnabled: boolean;
  requiresMasterPassword: boolean;
  screenCaptureSupported: boolean;
}

const METADATA_SETTINGS_KEY = "user_settings";
const METADATA_CURSOR_PREFIX = "sync_cursor:";
const METADATA_LOCAL_ACCOUNT_KEY = "local_only_account_v1";

interface LocalOnlyAccountRecord {
  userId: string;
  email: string;
  locale: "en" | "vi";
  personalVaultId: string;
  authKeyDigest: string;
  keys: SyncUserKeys;
  createdAt: string;
  updatedAt: string;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isServerUnreachableError(err: unknown): boolean {
  if (err instanceof DesktopApiError) {
    return err.status === 0;
  }
  return err instanceof TypeError || err instanceof Error;
}

function aadPendingMutation(mutationId: string): string {
  return `vaultkey:pending-mutation:v1:${mutationId}`;
}

export class DesktopVaultController {
  private readonly api: DesktopApiClient;
  private readonly platform: DesktopPlatformAdapter;
  private readonly listeners = new Set<() => void>();

  private authState: DesktopAuthScreenState = "loading";
  private accountMeta: CachedUserAccountMeta | null = null;
  private vaultKey: Uint8Array | null = null;
  private items: DecryptedItemEntry[] = [];
  private folders: DecryptedFolderEntry[] = [];
  private tags: DecryptedTagEntry[] = [];
  private settings: UserSettings = { ...DEFAULT_USER_SETTINGS };
  private isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  private isLocalOnly = false;
  private isSyncing = false;
  private pendingMutationsCount = 0;
  private clipboardStatus: ClipboardStatus = {
    active: false,
    remainingSeconds: 0,
    digest: null,
  };
  private biometricsAvailable = false;
  private biometricsEnabled = false;
  private requiresMasterPassword = true;

  private lastActivityAt = Date.now();
  private idleCheckTimer: ReturnType<typeof setInterval> | null = null;
  private syncInFlight: Promise<void> | null = null;
  private syncQueuedAfterCurrent = false;
  private lockGeneration = 0;
  private activityCleanup: (() => void) | null = null;
  private clipboardUnsubscribe: (() => void) | null = null;
  private pendingBiometricKey: Uint8Array | null = null;

  constructor(api: DesktopApiClient, platform: DesktopPlatformAdapter) {
    this.api = api;
    this.platform = platform;
    this.clipboardStatus = platform.clipboard.getStatus();
    this.clipboardUnsubscribe = platform.clipboard.subscribe((status) => {
      this.clipboardStatus = status;
      this.emit();
    });
  }

  private get effectiveOnline(): boolean {
    if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
      return navigator.onLine;
    }
    return this.isOnline;
  }

  public getSnapshot(): DesktopVaultSnapshot {
    return {
      authState: this.authState,
      accountMeta: this.accountMeta,
      items: this.items,
      folders: this.folders,
      tags: this.tags,
      settings: this.settings,
      isOnline: this.isLocalOnly ? false : this.effectiveOnline,
      isSyncing: this.isSyncing,
      pendingMutationsCount: this.isLocalOnly ? 0 : this.pendingMutationsCount,
      clipboardStatus: this.clipboardStatus,
      biometricsAvailable: this.biometricsAvailable,
      biometricsEnabled: this.biometricsEnabled,
      requiresMasterPassword: this.requiresMasterPassword,
      screenCaptureSupported: this.platform.screenCaptureProtection.isSupported(),
    };
  }

  public hasVaultKeyInMemory(): boolean {
    return this.vaultKey !== null;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private async refreshHelloPolicyState(): Promise<void> {
    const [avail, enabled, requiresMaster] = await Promise.all([
      this.platform.biometrics.isAvailable(),
      this.platform.biometrics.isEnabled(),
      this.platform.biometrics.requiresMasterPasswordOnLaunch(),
    ]);
    this.biometricsAvailable = avail;
    this.biometricsEnabled = enabled;
    this.requiresMasterPassword = requiresMaster;
  }

  public async initialize(): Promise<void> {
    const savedSettings =
      await this.platform.storage.loadMetadata<Partial<UserSettings>>(METADATA_SETTINGS_KEY);
    if (savedSettings) {
      this.settings = { ...DEFAULT_USER_SETTINGS, ...savedSettings };
    }

    if (this.settings.screenCaptureProtection) {
      await this.platform.screenCaptureProtection.setEnabled(true).catch(() => {});
    }

    const meta = await this.platform.storage.loadAccountMeta();
    this.accountMeta = meta;
    const localRecord = await this.platform.storage.loadMetadata<LocalOnlyAccountRecord>(
      METADATA_LOCAL_ACCOUNT_KEY,
    );
    this.isLocalOnly = Boolean(
      meta && localRecord && localRecord.email.toLowerCase() === meta.email.toLowerCase(),
    );

    await this.refreshHelloPolicyState();

    if (meta) {
      if (this.effectiveOnline && !this.isLocalOnly) {
        await this.api.tryRefresh();
      }
      this.authState = "locked";
    } else {
      this.authState = "unauthenticated";
    }

    this.setupGlobalListeners();
    this.emit();
  }

  public dispose(): void {
    this.stopIdleTimer();
    this.activityCleanup?.();
    this.activityCleanup = null;
    this.clipboardUnsubscribe?.();
    this.clipboardUnsubscribe = null;
  }

  private setupGlobalListeners(): void {
    if (typeof window === "undefined" || this.activityCleanup) {
      return;
    }

    const touchActivity = () => {
      this.lastActivityAt = Date.now();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        this.checkAutoLockIdle();
      }
    };

    const onOnline = () => {
      this.isOnline = true;
      this.emit();
      if (this.authState === "unlocked") {
        void this.syncNow();
      }
    };

    const onOffline = () => {
      this.isOnline = false;
      this.emit();
    };

    window.addEventListener("mousemove", touchActivity, { passive: true });
    window.addEventListener("keydown", touchActivity, { passive: true });
    window.addEventListener("mousedown", touchActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const systemLockUnsub = this.platform.onSystemLock?.(() => {
      void this.lock();
    });

    this.activityCleanup = () => {
      window.removeEventListener("mousemove", touchActivity);
      window.removeEventListener("keydown", touchActivity);
      window.removeEventListener("mousedown", touchActivity);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      systemLockUnsub?.();
    };
  }

  private startIdleTimer(): void {
    this.stopIdleTimer();
    this.lastActivityAt = Date.now();
    this.idleCheckTimer = setInterval(() => {
      this.checkAutoLockIdle();
    }, 1000);
  }

  private stopIdleTimer(): void {
    if (this.idleCheckTimer) {
      clearInterval(this.idleCheckTimer);
      this.idleCheckTimer = null;
    }
  }

  public checkAutoLockIdle(nowMs: number = Date.now()): void {
    if (this.authState !== "unlocked") return;
    const timeoutMinutes = this.settings.autoLockMinutes;
    if (!timeoutMinutes || timeoutMinutes <= 0) return;
    if (nowMs - this.lastActivityAt >= timeoutMinutes * 60_000) {
      void this.lock();
    }
  }

  public recordActivity(nowMs: number = Date.now()): void {
    this.lastActivityAt = nowMs;
  }

  public async prelogin(email: string): Promise<PreloginResponse> {
    const normalized = email.trim().toLowerCase();
    try {
      return await this.api.prelogin(normalized);
    } catch (err) {
      if (!isServerUnreachableError(err)) throw err;
      const localRecord = await this.platform.storage.loadMetadata<LocalOnlyAccountRecord>(
        METADATA_LOCAL_ACCOUNT_KEY,
      );
      if (localRecord && localRecord.email.toLowerCase() === normalized) {
        return {
          kdfAlgorithm: localRecord.keys.kdfAlgorithm,
          kdfMemoryKiB: localRecord.keys.kdfMemoryKiB,
          kdfIterations: localRecord.keys.kdfIterations,
          kdfParallelism: localRecord.keys.kdfParallelism,
          salt: localRecord.keys.salt,
        };
      }
      throw new Error(
        "No sync server reachable and no local vault found for this email. Create a new local account or start your sync server.",
      );
    }
  }

  public async login(payload: LoginRequest): Promise<LoginResponse> {
    const normalized = payload.email.trim().toLowerCase();
    try {
      const res = await this.api.login(payload);
      this.isLocalOnly = false;
      return res;
    } catch (err) {
      if (!isServerUnreachableError(err)) throw err;
      const localRecord = await this.platform.storage.loadMetadata<LocalOnlyAccountRecord>(
        METADATA_LOCAL_ACCOUNT_KEY,
      );
      if (!localRecord || localRecord.email.toLowerCase() !== normalized) {
        throw new Error("Incorrect master password or account not found locally.");
      }
      const candidateDigest = await sha256Hex(payload.authKey);
      if (candidateDigest !== localRecord.authKeyDigest) {
        throw new Error("Incorrect master password or recovery key.");
      }
      this.isLocalOnly = true;
      const nowIso = new Date().toISOString();
      return {
        status: "authenticated",
        user: {
          id: localRecord.userId,
          email: localRecord.email,
          locale: localRecord.locale,
        },
        personalVaultId: localRecord.personalVaultId,
        keys: localRecord.keys,
        session: {
          id: globalThis.crypto.randomUUID(),
          deviceName: payload.device?.deviceName ?? this.platform.deviceName,
          deviceType: "desktop",
          platform: payload.device?.platform ?? this.platform.platformName,
          lastActiveAt: nowIso,
          createdAt: localRecord.createdAt,
          current: true,
        },
        accessToken: "local-offline-session",
      };
    }
  }

  public async registerAndHoldVaultKey(
    registerRequest: RegisterRequest,
    vaultKey: Uint8Array,
  ): Promise<AuthSuccessResponse> {
    let auth: AuthSuccessResponse;
    let localMode = false;

    try {
      auth = await this.api.register(registerRequest);
    } catch (err) {
      if (!isServerUnreachableError(err)) {
        throw err;
      }
      // Standalone Windows mode: create a zero-knowledge local SQLite vault with zero server required
      localMode = true;
      const nowIso = new Date().toISOString();
      const localUserId = globalThis.crypto.randomUUID();
      const keys: SyncUserKeys = {
        kdfAlgorithm: registerRequest.kdfParams.algorithm,
        kdfMemoryKiB: registerRequest.kdfParams.memoryKiB,
        kdfIterations: registerRequest.kdfParams.iterations,
        kdfParallelism: registerRequest.kdfParams.parallelism,
        salt: registerRequest.salt,
        wrappedVaultKey: registerRequest.wrappedVaultKey,
        wrappedVaultKeyByRecovery: registerRequest.wrappedVaultKeyByRecovery ?? null,
        publicKey: registerRequest.publicKey,
        wrappedPrivateKey: registerRequest.wrappedPrivateKey,
        keyVersion: 1,
      };
      const localRecord: LocalOnlyAccountRecord = {
        userId: localUserId,
        email: registerRequest.email.trim().toLowerCase(),
        locale: registerRequest.locale === "vi" ? "vi" : "en",
        personalVaultId: registerRequest.personalVault.id,
        authKeyDigest: await sha256Hex(registerRequest.authKey),
        keys,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await this.platform.storage.saveMetadata(METADATA_LOCAL_ACCOUNT_KEY, localRecord);
      auth = {
        status: "authenticated",
        user: {
          id: localRecord.userId,
          email: localRecord.email,
          locale: localRecord.locale,
        },
        personalVaultId: localRecord.personalVaultId,
        keys,
        session: {
          id: globalThis.crypto.randomUUID(),
          deviceName: registerRequest.device?.deviceName ?? this.platform.deviceName,
          deviceType: "desktop",
          platform: registerRequest.device?.platform ?? this.platform.platformName,
          lastActiveAt: nowIso,
          createdAt: nowIso,
          current: true,
        },
        accessToken: "local-offline-session",
      };
    }

    this.isLocalOnly = localMode;
    const meta: CachedUserAccountMeta = {
      userId: auth.user.id,
      email: auth.user.email,
      locale: auth.user.locale === "vi" ? "vi" : "en",
      personalVaultId: auth.personalVaultId,
      keys: auth.keys,
      updatedAt: new Date().toISOString(),
    };
    await this.platform.storage.saveAccountMeta(meta);
    await this.platform.storage.saveMetadata(`${METADATA_CURSOR_PREFIX}${auth.personalVaultId}`, 0);
    await this.platform.biometrics.markMasterUnlocked().catch(() => {});
    await this.refreshHelloPolicyState();

    this.accountMeta = meta;
    this.vaultKey = vaultKey;
    this.items = [];
    this.folders = [];
    this.tags = [];
    this.pendingMutationsCount = 0;
    this.emit();
    return auth;
  }

  public finalizeSignupToVault(): void {
    if (!this.vaultKey || !this.accountMeta) return;
    this.authState = "unlocked";
    this.startIdleTimer();
    this.emit();
    if (this.effectiveOnline) {
      void this.syncNow();
    }
  }

  public async handleAuthenticated(auth: AuthSuccessResponse, vaultKey: Uint8Array): Promise<void> {
    const meta: CachedUserAccountMeta = {
      userId: auth.user.id,
      email: auth.user.email,
      locale: auth.user.locale === "vi" ? "vi" : "en",
      personalVaultId: auth.personalVaultId,
      keys: auth.keys,
      updatedAt: new Date().toISOString(),
    };
    await this.platform.storage.saveAccountMeta(meta);
    this.accountMeta = meta;
    await this.unlockWithVaultKey(vaultKey, { viaBiometrics: false });
  }

  public async unlockWithVaultKey(
    vaultKey: Uint8Array,
    options?: { viaBiometrics?: boolean },
  ): Promise<void> {
    if (!this.accountMeta) {
      zeroize(vaultKey);
      this.pendingBiometricKey = null;
      throw new Error("No cached account metadata");
    }

    const isBiometric =
      options?.viaBiometrics ??
      (this.pendingBiometricKey !== null && this.pendingBiometricKey === vaultKey);
    this.pendingBiometricKey = null;

    zeroize(this.vaultKey);
    this.vaultKey = vaultKey;

    if (!isBiometric) {
      await this.platform.biometrics.markMasterUnlocked().catch(() => {});
    }
    await this.refreshHelloPolicyState();

    if (!this.api.getAccessToken() && this.effectiveOnline) {
      await this.api.tryRefresh();
    }

    await this.loadLocalDecryptedState();
    this.authState = "unlocked";
    this.startIdleTimer();
    this.emit();

    if (this.effectiveOnline && this.api.getAccessToken()) {
      void this.syncNow();
    }
  }

  public async unlockWithBiometrics(): Promise<Uint8Array | null> {
    const vaultKey = await this.platform.biometrics.unlock();
    this.pendingBiometricKey = vaultKey;
    await this.refreshHelloPolicyState();
    this.emit();
    return vaultKey;
  }

  public async toggleBiometrics(enabled: boolean): Promise<void> {
    if (enabled) {
      if (!this.vaultKey) {
        throw new Error("Vault must be unlocked to enable Windows Hello");
      }
      await this.platform.biometrics.enable(this.vaultKey);
    } else {
      await this.platform.biometrics.disable();
    }
    await this.refreshHelloPolicyState();
    this.emit();
  }

  public async lock(): Promise<void> {
    this.lockGeneration += 1;
    this.syncQueuedAfterCurrent = false;
    this.stopIdleTimer();
    zeroize(this.vaultKey);
    this.vaultKey = null;
    this.items = [];
    this.folders = [];
    this.tags = [];
    this.platform.favicon.revokeAll();
    await this.platform.clipboard.clearIfUnchanged();
    await this.refreshHelloPolicyState();
    this.authState = this.accountMeta ? "locked" : "unauthenticated";
    this.emit();
  }

  public async signOut(): Promise<void> {
    this.lockGeneration += 1;
    this.syncQueuedAfterCurrent = false;
    this.stopIdleTimer();
    try {
      if (this.api.getAccessToken()) {
        await this.api.logout();
      } else {
        await this.api.clearStoredRefreshToken();
      }
    } catch {
      await this.api.clearStoredRefreshToken();
    }
    zeroize(this.vaultKey);
    this.vaultKey = null;
    this.accountMeta = null;
    this.items = [];
    this.folders = [];
    this.tags = [];
    this.pendingMutationsCount = 0;
    this.platform.favicon.revokeAll();
    await this.platform.clipboard.clearIfUnchanged();
    if (!this.isLocalOnly) {
      await this.platform.storage.clearAll();
    }
    await this.refreshHelloPolicyState();
    this.authState = "unauthenticated";
    this.emit();
  }

  public async copySecret(text: string): Promise<void> {
    await this.platform.clipboard.copySecret(text, this.settings.clipboardClearSeconds);
  }

  public async updateSettings(patch: Partial<UserSettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    await this.platform.storage.saveMetadata(METADATA_SETTINGS_KEY, this.settings);
    if (patch.screenCaptureProtection !== undefined) {
      await this.platform.screenCaptureProtection.setEnabled(patch.screenCaptureProtection);
    }
    if (patch.autoLockMinutes !== undefined && this.authState === "unlocked") {
      this.startIdleTimer();
    }
    this.emit();
  }

  public async changeMasterPassword(
    payload: ChangePasswordRequest,
  ): Promise<{ keyVersion: number }> {
    let res: { keyVersion: number };
    if (this.isLocalOnly) {
      const localRecord = await this.platform.storage.loadMetadata<LocalOnlyAccountRecord>(
        METADATA_LOCAL_ACCOUNT_KEY,
      );
      if (!localRecord) throw new Error("Local account metadata missing.");
      const oldDigest = await sha256Hex(payload.oldAuthKey);
      if (oldDigest !== localRecord.authKeyDigest) {
        throw new Error("Current master password is incorrect.");
      }
      const nextKeyVersion = localRecord.keys.keyVersion + 1;
      const nextKeys: SyncUserKeys = {
        ...localRecord.keys,
        kdfAlgorithm: payload.newKdfParams.algorithm,
        kdfMemoryKiB: payload.newKdfParams.memoryKiB,
        kdfIterations: payload.newKdfParams.iterations,
        kdfParallelism: payload.newKdfParams.parallelism,
        salt: payload.newSalt,
        wrappedVaultKey: payload.newWrappedVaultKey,
        keyVersion: nextKeyVersion,
      };
      await this.platform.storage.saveMetadata(METADATA_LOCAL_ACCOUNT_KEY, {
        ...localRecord,
        authKeyDigest: await sha256Hex(payload.newAuthKey),
        keys: nextKeys,
        updatedAt: new Date().toISOString(),
      });
      res = { keyVersion: nextKeyVersion };
    } else {
      res = await this.api.changePassword(payload);
    }
    if (this.accountMeta) {
      this.accountMeta = {
        ...this.accountMeta,
        keys: {
          ...this.accountMeta.keys,
          kdfAlgorithm: payload.newKdfParams.algorithm,
          kdfMemoryKiB: payload.newKdfParams.memoryKiB,
          kdfIterations: payload.newKdfParams.iterations,
          kdfParallelism: payload.newKdfParams.parallelism,
          salt: payload.newSalt,
          wrappedVaultKey: payload.newWrappedVaultKey,
          keyVersion: res.keyVersion,
        },
        updatedAt: new Date().toISOString(),
      };
      await this.platform.storage.saveAccountMeta(this.accountMeta);
      this.emit();
    }
    return res;
  }

  public async deleteAccount(payload: DeleteAccountRequest): Promise<void> {
    if (this.isLocalOnly) {
      const localRecord = await this.platform.storage.loadMetadata<LocalOnlyAccountRecord>(
        METADATA_LOCAL_ACCOUNT_KEY,
      );
      if (localRecord) {
        const digest = await sha256Hex(payload.authKey);
        if (digest !== localRecord.authKeyDigest) {
          throw new Error("Incorrect master password.");
        }
      }
      this.isLocalOnly = false;
      await this.platform.storage.clearAll();
      await this.signOut();
      return;
    }
    await this.api.deleteAccount(payload);
    await this.signOut();
  }

  public async checkHibpPrefix(prefix5: string): Promise<string> {
    return this.api.checkHibpPrefix(prefix5);
  }

  public async decryptItemVersions(item: VaultItem): Promise<DecryptedItemVersion[]> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const startGen = this.lockGeneration;
    const vaultId = this.accountMeta.personalVaultId;
    const workingKey = new Uint8Array(this.vaultKey);
    try {
      const { versions } = await this.api.getItemVersions(vaultId, item.id);
      if (this.vaultKey === null || this.lockGeneration !== startGen) {
        throw new Error("Vault is locked");
      }
      return await Promise.all(
        versions.map(async (v) => ({
          id: v.id,
          revision: v.revision,
          createdAt: v.createdAt,
          item: await decryptJsonWireRecord<VaultItem>(
            { encryptedBlob: v.encryptedBlob, nonce: v.nonce },
            workingKey,
            aadItem(vaultId, item.id, item.type),
          ),
        })),
      );
    } finally {
      zeroize(workingKey);
    }
  }

  public async restoreItemVersion(restoredItem: VaultItem): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    await this.saveItem(restoredItem, false);
  }

  private async decryptPendingMutation(
    mut: EncryptedPendingMutation,
    vaultKey: Uint8Array,
  ): Promise<PendingMutation> {
    if (mut.op === "delete" || !mut.encryptedPayload) {
      return {
        mutationId: mut.mutationId,
        entityKind: mut.entityKind,
        entityId: mut.entityId,
        op: "delete",
        baseRevision: mut.baseRevision,
        permanent: mut.permanent,
        queuedAt: mut.queuedAt,
      } as PendingMutation;
    }

    const payload = await decryptJsonEnvelope<{
      item?: VaultItem;
      folder?: Folder;
      tag?: Tag;
    }>(mut.encryptedPayload, vaultKey, aadPendingMutation(mut.mutationId));

    if (mut.entityKind === "item") {
      return {
        mutationId: mut.mutationId,
        entityKind: "item",
        entityId: mut.entityId,
        op: mut.op,
        baseRevision: mut.baseRevision,
        localItem: payload.item,
        queuedAt: mut.queuedAt,
      };
    }
    if (mut.entityKind === "folder") {
      return {
        mutationId: mut.mutationId,
        entityKind: "folder",
        entityId: mut.entityId,
        op: mut.op,
        baseRevision: mut.baseRevision,
        localFolder: payload.folder,
        queuedAt: mut.queuedAt,
      };
    }
    return {
      mutationId: mut.mutationId,
      entityKind: "tag",
      entityId: mut.entityId,
      op: mut.op,
      baseRevision: mut.baseRevision,
      localTag: payload.tag,
      queuedAt: mut.queuedAt,
    };
  }

  private async encryptPendingMutation(
    vaultId: string,
    mut: PendingMutation,
    vaultKey: Uint8Array,
  ): Promise<EncryptedPendingMutation> {
    let encryptedPayload: EncryptedPendingMutation["encryptedPayload"] = null;
    if (mut.op !== "delete") {
      const raw =
        mut.entityKind === "item"
          ? { item: mut.localItem }
          : mut.entityKind === "folder"
            ? { folder: mut.localFolder }
            : { tag: mut.localTag };
      encryptedPayload = await encryptJsonEnvelope(
        raw,
        vaultKey,
        aadPendingMutation(mut.mutationId),
      );
    }

    return {
      mutationId: mut.mutationId,
      vaultId,
      entityKind: mut.entityKind,
      entityId: mut.entityId,
      op: mut.op,
      baseRevision: mut.baseRevision,
      permanent: mut.permanent,
      encryptedPayload,
      queuedAt: mut.queuedAt,
    };
  }

  private async loadLocalDecryptedState(): Promise<void> {
    if (!this.accountMeta || !this.vaultKey) return;
    const startGen = this.lockGeneration;
    const vaultId = this.accountMeta.personalVaultId;
    const workingKey = new Uint8Array(this.vaultKey);

    try {
      const [cachedEntities, pendingEncrypted] = await Promise.all([
        this.platform.storage.loadEntities(vaultId),
        this.platform.storage.loadPendingMutations(vaultId),
      ]);
      if (this.vaultKey === null || this.lockGeneration !== startGen) return;

      const nextItems: DecryptedItemEntry[] = [];
      const nextFolders: DecryptedFolderEntry[] = [];
      const nextTags: DecryptedTagEntry[] = [];

      for (const ent of cachedEntities) {
        if (this.vaultKey === null || this.lockGeneration !== startGen) return;
        if (ent.entityKind === "item" && ent.itemType) {
          const item = await decryptJsonWireRecord<VaultItem>(
            { encryptedBlob: ent.encryptedBlob, nonce: ent.nonce },
            workingKey,
            aadItem(ent.vaultId, ent.id, ent.itemType),
          );
          nextItems.push({
            item,
            revision: ent.revision,
            syncSeq: ent.syncSeq,
            deletedAt: ent.deletedAt,
          });
        } else if (ent.entityKind === "folder") {
          const folder = await decryptJsonWireRecord<Folder>(
            { encryptedBlob: ent.encryptedBlob, nonce: ent.nonce },
            workingKey,
            aadFolder(ent.vaultId, ent.id),
          );
          nextFolders.push({
            folder,
            revision: ent.revision,
            syncSeq: ent.syncSeq,
            deletedAt: ent.deletedAt,
          });
        } else if (ent.entityKind === "tag") {
          const tag = await decryptJsonWireRecord<Tag>(
            { encryptedBlob: ent.encryptedBlob, nonce: ent.nonce },
            workingKey,
            aadTag(ent.vaultId, ent.id),
          );
          nextTags.push({
            tag,
            revision: ent.revision,
            syncSeq: ent.syncSeq,
            deletedAt: ent.deletedAt,
          });
        }
      }

      if (this.vaultKey === null || this.lockGeneration !== startGen) return;
      this.items = nextItems;
      this.folders = nextFolders;
      this.tags = nextTags;
      this.pendingMutationsCount = pendingEncrypted.length;
    } finally {
      zeroize(workingKey);
    }
  }

  private buildLocalVaultState(
    cursor: number,
    pendingMutations: PendingMutation[],
  ): LocalVaultState {
    const state = createEmptyVaultState();
    state.lastSyncCursor = cursor;
    for (const e of this.items) {
      state.items[e.item.id] = e;
    }
    for (const f of this.folders) {
      state.folders[f.folder.id] = f;
    }
    for (const tg of this.tags) {
      state.tags[tg.tag.id] = tg;
    }
    state.pendingMutations = pendingMutations;
    return state;
  }

  private async persistVaultState(
    vaultId: string,
    state: LocalVaultState,
    vaultKey: Uint8Array,
    purgedIds?: { items: string[]; folders: string[]; tags: string[] },
    processedMutationIds?: Set<string>,
    expectedGen?: number,
  ): Promise<void> {
    const isAborted = () =>
      this.vaultKey === null || (expectedGen !== undefined && this.lockGeneration !== expectedGen);

    if (isAborted()) return;

    const dirtyEntityIds = new Set<string>();
    let concurrentlyAddedEncrypted: EncryptedPendingMutation[] = [];
    if (processedMutationIds) {
      const currentStored = await this.platform.storage.loadPendingMutations(vaultId);
      if (isAborted()) return;
      concurrentlyAddedEncrypted = currentStored.filter(
        (m) => !processedMutationIds.has(m.mutationId),
      );
      for (const m of concurrentlyAddedEncrypted) {
        dirtyEntityIds.add(`${m.entityKind}:${m.entityId}`);
      }
    }

    const entities: EncryptedCachedEntity[] = [];

    for (const rec of Object.values(state.items)) {
      if (dirtyEntityIds.has(`item:${rec.item.id}`)) continue;
      if (isAborted()) return;
      const wire = await encryptJsonWireRecord(
        rec.item,
        vaultKey,
        aadItem(vaultId, rec.item.id, rec.item.type),
      );
      entities.push({
        id: rec.item.id,
        vaultId,
        entityKind: "item",
        itemType: rec.item.type,
        folderId: rec.item.folderId,
        encryptedBlob: wire.encryptedBlob,
        nonce: wire.nonce,
        revision: rec.revision,
        syncSeq: rec.syncSeq,
        deletedAt: rec.deletedAt,
      });
    }

    for (const rec of Object.values(state.folders)) {
      if (dirtyEntityIds.has(`folder:${rec.folder.id}`)) continue;
      if (isAborted()) return;
      const wire = await encryptJsonWireRecord(
        rec.folder,
        vaultKey,
        aadFolder(vaultId, rec.folder.id),
      );
      entities.push({
        id: rec.folder.id,
        vaultId,
        entityKind: "folder",
        parentId: rec.folder.parentId,
        encryptedBlob: wire.encryptedBlob,
        nonce: wire.nonce,
        revision: rec.revision,
        syncSeq: rec.syncSeq,
        deletedAt: rec.deletedAt,
      });
    }

    for (const rec of Object.values(state.tags)) {
      if (dirtyEntityIds.has(`tag:${rec.tag.id}`)) continue;
      if (isAborted()) return;
      const wire = await encryptJsonWireRecord(rec.tag, vaultKey, aadTag(vaultId, rec.tag.id));
      entities.push({
        id: rec.tag.id,
        vaultId,
        entityKind: "tag",
        encryptedBlob: wire.encryptedBlob,
        nonce: wire.nonce,
        revision: rec.revision,
        syncSeq: rec.syncSeq,
        deletedAt: rec.deletedAt,
      });
    }

    if (isAborted()) return;
    await this.platform.storage.saveEntities(entities);

    if (purgedIds) {
      for (const id of purgedIds.items) {
        if (!dirtyEntityIds.has(`item:${id}`) && !isAborted()) {
          await this.platform.storage.deleteEntity(vaultId, "item", id);
        }
      }
      for (const id of purgedIds.folders) {
        if (!dirtyEntityIds.has(`folder:${id}`) && !isAborted()) {
          await this.platform.storage.deleteEntity(vaultId, "folder", id);
        }
      }
      for (const id of purgedIds.tags) {
        if (!dirtyEntityIds.has(`tag:${id}`) && !isAborted()) {
          await this.platform.storage.deleteEntity(vaultId, "tag", id);
        }
      }
    }

    if (isAborted()) return;
    const encryptedPending = await Promise.all(
      state.pendingMutations.map((m) => this.encryptPendingMutation(vaultId, m, vaultKey)),
    );
    const mergedPendingMap = new Map<string, EncryptedPendingMutation>();
    for (const m of encryptedPending) {
      mergedPendingMap.set(m.mutationId, m);
    }
    for (const m of concurrentlyAddedEncrypted) {
      mergedPendingMap.set(m.mutationId, m);
    }
    const mergedPending = Array.from(mergedPendingMap.values());
    if (isAborted()) return;
    await this.platform.storage.replacePendingMutations(vaultId, mergedPending);
    await this.platform.storage.saveMetadata(
      `${METADATA_CURSOR_PREFIX}${vaultId}`,
      state.lastSyncCursor,
    );

    if (isAborted()) return;
    if (concurrentlyAddedEncrypted.length > 0) {
      await this.loadLocalDecryptedState();
    } else {
      this.items = Object.values(state.items);
      this.folders = Object.values(state.folders);
      this.tags = Object.values(state.tags);
      this.pendingMutationsCount = mergedPending.length;
    }
  }

  private async enqueueAndPersistItemMutation(
    item: VaultItem,
    op: "create" | "update" | "delete",
    baseRevision: number,
    options?: { deletedAt?: string | null; permanent?: boolean },
  ): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const startGen = this.lockGeneration;
    const vaultId = this.accountMeta.personalVaultId;
    const workingKey = new Uint8Array(this.vaultKey);
    const nowIso = new Date().toISOString();

    try {
      const wire =
        op === "delete" && options?.permanent
          ? null
          : await encryptJsonWireRecord(item, workingKey, aadItem(vaultId, item.id, item.type));

      const mutation: PendingItemMutation = {
        mutationId: globalThis.crypto.randomUUID(),
        entityKind: "item",
        entityId: item.id,
        op,
        baseRevision,
        localItem: op === "delete" ? undefined : item,
        permanent: options?.permanent,
        queuedAt: nowIso,
      };

      const encryptedMut = await this.encryptPendingMutation(vaultId, mutation, workingKey);

      if (this.vaultKey === null || this.lockGeneration !== startGen) {
        return;
      }

      if (op === "delete" && options?.permanent) {
        this.items = this.items.filter((e) => e.item.id !== item.id);
        await this.platform.storage.deleteEntity(vaultId, "item", item.id);
      } else if (wire) {
        const updatedRec: DecryptedItemEntry = {
          item,
          revision: baseRevision,
          syncSeq: this.items.find((e) => e.item.id === item.id)?.syncSeq ?? 0,
          deletedAt: options?.deletedAt ?? null,
        };
        const exists = this.items.some((e) => e.item.id === item.id);
        this.items = exists
          ? this.items.map((e) => (e.item.id === item.id ? updatedRec : e))
          : [...this.items, updatedRec];

        await this.platform.storage.saveEntity({
          id: item.id,
          vaultId,
          entityKind: "item",
          itemType: item.type,
          folderId: item.folderId,
          encryptedBlob: wire.encryptedBlob,
          nonce: wire.nonce,
          revision: updatedRec.revision,
          syncSeq: updatedRec.syncSeq,
          deletedAt: updatedRec.deletedAt,
        });
      }

      if (this.vaultKey === null || this.lockGeneration !== startGen) {
        return;
      }

      if (!this.isLocalOnly) {
        await this.platform.storage.savePendingMutation(encryptedMut);
        this.pendingMutationsCount += 1;
      }
      this.emit();

      if (!this.isLocalOnly && this.effectiveOnline && this.api.getAccessToken()) {
        await this.syncNow();
      }
    } finally {
      zeroize(workingKey);
    }
  }

  public async saveItem(item: VaultItem, isNew: boolean): Promise<void> {
    const existing = this.items.find((e) => e.item.id === item.id);
    const baseRevision = isNew ? 0 : (existing?.revision ?? 1);
    await this.enqueueAndPersistItemMutation(item, isNew ? "create" : "update", baseRevision);
  }

  public async moveToTrash(entry: DecryptedItemEntry): Promise<void> {
    await this.enqueueAndPersistItemMutation(entry.item, "delete", entry.revision, {
      deletedAt: new Date().toISOString(),
      permanent: false,
    });
  }

  public async permanentDeleteItem(entry: DecryptedItemEntry): Promise<void> {
    await this.enqueueAndPersistItemMutation(entry.item, "delete", entry.revision, {
      permanent: true,
    });
  }

  public async restoreItem(entry: DecryptedItemEntry): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const startGen = this.lockGeneration;
    const vaultId = this.accountMeta.personalVaultId;
    if (this.effectiveOnline && this.api.getAccessToken()) {
      const workingKey = new Uint8Array(this.vaultKey);
      try {
        const { item: serverEntity } = await this.api.restoreItem(vaultId, entry.item.id);
        if (this.vaultKey === null || this.lockGeneration !== startGen) return;
        const decrypted = await decryptJsonWireRecord<VaultItem>(
          { encryptedBlob: serverEntity.encryptedBlob, nonce: serverEntity.nonce },
          workingKey,
          aadItem(vaultId, serverEntity.id, serverEntity.type),
        );
        if (this.vaultKey === null || this.lockGeneration !== startGen) return;
        const updatedRec: DecryptedItemEntry = {
          item: decrypted,
          revision: serverEntity.revision,
          syncSeq: serverEntity.syncSeq,
          deletedAt: null,
        };
        this.items = this.items.map((e) => (e.item.id === decrypted.id ? updatedRec : e));
        await this.platform.storage.saveEntity({
          id: serverEntity.id,
          vaultId,
          entityKind: "item",
          itemType: serverEntity.type,
          folderId: serverEntity.folderId,
          encryptedBlob: serverEntity.encryptedBlob,
          nonce: serverEntity.nonce,
          revision: serverEntity.revision,
          syncSeq: serverEntity.syncSeq,
          deletedAt: null,
        });
        this.emit();
        return;
      } finally {
        zeroize(workingKey);
      }
    }
    await this.enqueueAndPersistItemMutation(entry.item, "update", entry.revision, {
      deletedAt: null,
    });
  }

  public async keepConflictBoth(conflictItem: VaultItem): Promise<void> {
    const cleaned: VaultItem = {
      ...conflictItem,
      conflictOf: undefined,
      conflictDetectedAt: undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.saveItem(cleaned, false);
  }

  public async discardConflictCopy(conflictItem: VaultItem): Promise<void> {
    const existing = this.items.find((e) => e.item.id === conflictItem.id);
    if (!existing) return;
    await this.permanentDeleteItem(existing);
  }

  public async createFolder(name: string): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const vaultId = this.accountMeta.personalVaultId;
    const nowIso = new Date().toISOString();
    const folder: Folder = {
      id: globalThis.crypto.randomUUID(),
      vaultId,
      parentId: null,
      name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const rec: DecryptedFolderEntry = { folder, revision: 1, syncSeq: 0, deletedAt: null };
    this.folders = [...this.folders, rec];
    const wire = await encryptJsonWireRecord(folder, this.vaultKey, aadFolder(vaultId, folder.id));
    await this.platform.storage.saveEntity({
      id: folder.id,
      vaultId,
      entityKind: "folder",
      parentId: null,
      encryptedBlob: wire.encryptedBlob,
      nonce: wire.nonce,
      revision: 1,
      syncSeq: 0,
      deletedAt: null,
    });
    const mut: PendingFolderMutation = {
      mutationId: globalThis.crypto.randomUUID(),
      entityKind: "folder",
      entityId: folder.id,
      op: "create",
      baseRevision: 0,
      localFolder: folder,
      queuedAt: nowIso,
    };
    if (!this.isLocalOnly) {
      await this.platform.storage.savePendingMutation(
        await this.encryptPendingMutation(vaultId, mut, this.vaultKey),
      );
      this.pendingMutationsCount += 1;
    }
    this.emit();
    if (!this.isLocalOnly && this.effectiveOnline && this.api.getAccessToken()) {
      await this.syncNow();
    }
  }

  public async renameFolder(folderId: string, name: string): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const existing = this.folders.find((f) => f.folder.id === folderId);
    if (!existing) return;
    const vaultId = this.accountMeta.personalVaultId;
    const nowIso = new Date().toISOString();
    const updated: Folder = { ...existing.folder, name, updatedAt: nowIso };
    this.folders = this.folders.map((f) =>
      f.folder.id === folderId ? { ...f, folder: updated } : f,
    );
    const wire = await encryptJsonWireRecord(updated, this.vaultKey, aadFolder(vaultId, folderId));
    await this.platform.storage.saveEntity({
      id: folderId,
      vaultId,
      entityKind: "folder",
      parentId: updated.parentId,
      encryptedBlob: wire.encryptedBlob,
      nonce: wire.nonce,
      revision: existing.revision,
      syncSeq: existing.syncSeq,
      deletedAt: existing.deletedAt,
    });
    const mut: PendingFolderMutation = {
      mutationId: globalThis.crypto.randomUUID(),
      entityKind: "folder",
      entityId: folderId,
      op: "update",
      baseRevision: existing.revision,
      localFolder: updated,
      queuedAt: nowIso,
    };
    if (!this.isLocalOnly) {
      await this.platform.storage.savePendingMutation(
        await this.encryptPendingMutation(vaultId, mut, this.vaultKey),
      );
      this.pendingMutationsCount += 1;
    }
    this.emit();
    if (!this.isLocalOnly && this.effectiveOnline && this.api.getAccessToken()) {
      await this.syncNow();
    }
  }

  public async deleteFolder(folderId: string): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const existing = this.folders.find((f) => f.folder.id === folderId);
    if (!existing) return;
    const vaultId = this.accountMeta.personalVaultId;
    const nowIso = new Date().toISOString();
    this.folders = this.folders.filter((f) => f.folder.id !== folderId);
    await this.platform.storage.deleteEntity(vaultId, "folder", folderId);
    const mut: PendingFolderMutation = {
      mutationId: globalThis.crypto.randomUUID(),
      entityKind: "folder",
      entityId: folderId,
      op: "delete",
      baseRevision: existing.revision,
      permanent: true,
      queuedAt: nowIso,
    };
    if (!this.isLocalOnly) {
      await this.platform.storage.savePendingMutation(
        await this.encryptPendingMutation(vaultId, mut, this.vaultKey),
      );
      this.pendingMutationsCount += 1;
    }
    this.emit();
    if (!this.isLocalOnly && this.effectiveOnline && this.api.getAccessToken()) {
      await this.syncNow();
    }
  }

  public async createTag(name: string): Promise<void> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const vaultId = this.accountMeta.personalVaultId;
    const nowIso = new Date().toISOString();
    const tag: Tag = {
      id: globalThis.crypto.randomUUID(),
      vaultId,
      name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const rec: DecryptedTagEntry = { tag, revision: 1, syncSeq: 0, deletedAt: null };
    this.tags = [...this.tags, rec];
    const wire = await encryptJsonWireRecord(tag, this.vaultKey, aadTag(vaultId, tag.id));
    await this.platform.storage.saveEntity({
      id: tag.id,
      vaultId,
      entityKind: "tag",
      encryptedBlob: wire.encryptedBlob,
      nonce: wire.nonce,
      revision: 1,
      syncSeq: 0,
      deletedAt: null,
    });
    const mut: PendingTagMutation = {
      mutationId: globalThis.crypto.randomUUID(),
      entityKind: "tag",
      entityId: tag.id,
      op: "create",
      baseRevision: 0,
      localTag: tag,
      queuedAt: nowIso,
    };
    if (!this.isLocalOnly) {
      await this.platform.storage.savePendingMutation(
        await this.encryptPendingMutation(vaultId, mut, this.vaultKey),
      );
      this.pendingMutationsCount += 1;
    }
    this.emit();
    if (!this.isLocalOnly && this.effectiveOnline && this.api.getAccessToken()) {
      await this.syncNow();
    }
  }

  public async importParsedVault(
    folders: Folder[],
    items: VaultItem[],
    tags: Tag[] = [],
  ): Promise<{ folders: number; tags: number; items: number }> {
    if (!this.vaultKey || !this.accountMeta) throw new Error("Vault is locked");
    const startGen = this.lockGeneration;
    const vaultId = this.accountMeta.personalVaultId;
    const workingKey = new Uint8Array(this.vaultKey);
    const nowIso = new Date().toISOString();

    const assertUnlocked = () => {
      if (this.vaultKey === null || this.lockGeneration !== startGen) {
        throw new Error("Vault is locked");
      }
    };

    try {
      const normalizedFolders: Folder[] = folders.map((f) => ({ ...f, vaultId }));
      const normalizedTags: Tag[] = tags.map((tg) => ({ ...tg, vaultId }));
      const normalizedItems: VaultItem[] = items.map((it) => ({ ...it, vaultId }));

      const encryptedFolders: CreateFolderRequest[] = [];
      const encryptedTags: CreateTagRequest[] = [];
      const encryptedItems: CreateItemRequest[] = [];
      const cachedEntities: EncryptedCachedEntity[] = [];

      for (const folder of normalizedFolders) {
        assertUnlocked();
        const wire = await encryptJsonWireRecord(folder, workingKey, aadFolder(vaultId, folder.id));
        encryptedFolders.push({
          id: folder.id,
          parentId: folder.parentId,
          encryptedName: wire.encryptedBlob,
          nonce: wire.nonce,
        });
        cachedEntities.push({
          id: folder.id,
          vaultId,
          entityKind: "folder",
          parentId: folder.parentId,
          encryptedBlob: wire.encryptedBlob,
          nonce: wire.nonce,
          revision: 1,
          syncSeq: 0,
          deletedAt: null,
        });
      }

      for (const tag of normalizedTags) {
        assertUnlocked();
        const wire = await encryptJsonWireRecord(tag, workingKey, aadTag(vaultId, tag.id));
        encryptedTags.push({
          id: tag.id,
          encryptedName: wire.encryptedBlob,
          nonce: wire.nonce,
        });
        cachedEntities.push({
          id: tag.id,
          vaultId,
          entityKind: "tag",
          encryptedBlob: wire.encryptedBlob,
          nonce: wire.nonce,
          revision: 1,
          syncSeq: 0,
          deletedAt: null,
        });
      }

      for (const item of normalizedItems) {
        assertUnlocked();
        const wire = await encryptJsonWireRecord(
          item,
          workingKey,
          aadItem(vaultId, item.id, item.type),
        );
        encryptedItems.push({
          id: item.id,
          folderId: item.folderId,
          type: item.type,
          encryptedBlob: wire.encryptedBlob,
          nonce: wire.nonce,
        });
        cachedEntities.push({
          id: item.id,
          vaultId,
          entityKind: "item",
          itemType: item.type,
          folderId: item.folderId,
          encryptedBlob: wire.encryptedBlob,
          nonce: wire.nonce,
          revision: 1,
          syncSeq: 0,
          deletedAt: null,
        });
      }

      const folderMap = new Map(this.folders.map((f) => [f.folder.id, f]));
      for (const f of normalizedFolders) {
        folderMap.set(f.id, { folder: f, revision: 1, syncSeq: 0, deletedAt: null });
      }
      const tagMap = new Map(this.tags.map((tg) => [tg.tag.id, tg]));
      for (const tg of normalizedTags) {
        tagMap.set(tg.id, { tag: tg, revision: 1, syncSeq: 0, deletedAt: null });
      }
      const itemMap = new Map(this.items.map((it) => [it.item.id, it]));
      for (const it of normalizedItems) {
        itemMap.set(it.id, { item: it, revision: 1, syncSeq: 0, deletedAt: null });
      }

      if (!this.isLocalOnly && this.effectiveOnline && this.api.getAccessToken()) {
        const BATCH_SIZE = 500;
        if (encryptedItems.length === 0) {
          if (encryptedFolders.length > 0 || encryptedTags.length > 0) {
            await this.api.bulkImport(vaultId, {
              folders: encryptedFolders,
              tags: encryptedTags,
              items: [],
            });
          }
        } else {
          for (let offset = 0; offset < encryptedItems.length; offset += BATCH_SIZE) {
            assertUnlocked();
            const itemChunk = encryptedItems.slice(offset, offset + BATCH_SIZE);
            await this.api.bulkImport(vaultId, {
              folders: offset === 0 ? encryptedFolders : [],
              tags: offset === 0 ? encryptedTags : [],
              items: itemChunk,
            });
          }
        }

        assertUnlocked();
        if (cachedEntities.length > 0) {
          await this.platform.storage.saveEntities(cachedEntities);
        }
        assertUnlocked();
        this.folders = Array.from(folderMap.values());
        this.tags = Array.from(tagMap.values());
        this.items = Array.from(itemMap.values());
        this.emit();
        await this.syncNow();
      } else {
        assertUnlocked();
        if (cachedEntities.length > 0) {
          await this.platform.storage.saveEntities(cachedEntities);
        }
        const pendingMutations: PendingMutation[] = [
          ...normalizedFolders.map((folder): PendingFolderMutation => ({
            mutationId: globalThis.crypto.randomUUID(),
            entityKind: "folder",
            entityId: folder.id,
            op: "create",
            baseRevision: 0,
            localFolder: folder,
            queuedAt: nowIso,
          })),
          ...normalizedTags.map((tag): PendingTagMutation => ({
            mutationId: globalThis.crypto.randomUUID(),
            entityKind: "tag",
            entityId: tag.id,
            op: "create",
            baseRevision: 0,
            localTag: tag,
            queuedAt: nowIso,
          })),
          ...normalizedItems.map((item): PendingItemMutation => ({
            mutationId: globalThis.crypto.randomUUID(),
            entityKind: "item",
            entityId: item.id,
            op: "create",
            baseRevision: 0,
            localItem: item,
            queuedAt: nowIso,
          })),
        ];

        if (!this.isLocalOnly) {
          for (const mut of pendingMutations) {
            assertUnlocked();
            await this.platform.storage.savePendingMutation(
              await this.encryptPendingMutation(vaultId, mut, workingKey),
            );
          }
          this.pendingMutationsCount += pendingMutations.length;
        }
        assertUnlocked();
        this.folders = Array.from(folderMap.values());
        this.tags = Array.from(tagMap.values());
        this.items = Array.from(itemMap.values());
        this.emit();
      }

      return {
        folders: normalizedFolders.length,
        tags: normalizedTags.length,
        items: normalizedItems.length,
      };
    } finally {
      zeroize(workingKey);
    }
  }

  public async syncNow(): Promise<void> {
    if (this.isLocalOnly) {
      return;
    }
    if (this.syncInFlight) {
      this.syncQueuedAfterCurrent = true;
      return this.syncInFlight;
    }
    if (!this.vaultKey || !this.accountMeta || !this.effectiveOnline) {
      return;
    }

    const startGen = this.lockGeneration;
    this.syncQueuedAfterCurrent = false;
    this.syncInFlight = (async () => {
      do {
        this.syncQueuedAfterCurrent = false;
        await this.runSyncInternal();
      } while (
        this.syncQueuedAfterCurrent &&
        this.vaultKey !== null &&
        this.lockGeneration === startGen &&
        this.effectiveOnline
      );
    })().finally(() => {
      this.syncInFlight = null;
      this.syncQueuedAfterCurrent = false;
      this.isSyncing = false;
      this.emit();
    });
    return this.syncInFlight;
  }

  private async decryptSyncItem(s: SyncEntityItem, vaultKey: Uint8Array): Promise<LocalItemRecord> {
    const item = await decryptJsonWireRecord<VaultItem>(
      { encryptedBlob: s.encryptedBlob, nonce: s.nonce },
      vaultKey,
      aadItem(s.vaultId, s.id, s.type),
    );
    return { item, revision: s.revision, syncSeq: s.syncSeq, deletedAt: s.deletedAt };
  }

  private async decryptSyncFolder(
    s: SyncEntityFolder,
    vaultKey: Uint8Array,
  ): Promise<LocalFolderRecord> {
    const folder = await decryptJsonWireRecord<Folder>(
      { encryptedBlob: s.encryptedName, nonce: s.nonce },
      vaultKey,
      aadFolder(s.vaultId, s.id),
    );
    return { folder, revision: s.revision, syncSeq: s.syncSeq, deletedAt: s.deletedAt };
  }

  private async decryptSyncTag(s: SyncEntityTag, vaultKey: Uint8Array): Promise<LocalTagRecord> {
    const tag = await decryptJsonWireRecord<Tag>(
      { encryptedBlob: s.encryptedName, nonce: s.nonce },
      vaultKey,
      aadTag(s.vaultId, s.id),
    );
    return { tag, revision: s.revision, syncSeq: s.syncSeq, deletedAt: s.deletedAt };
  }

  private async pushPendingQueue(
    vaultId: string,
    vaultKey: Uint8Array,
    state: LocalVaultState,
    expectedGen?: number,
  ): Promise<LocalVaultState> {
    let working = state;
    const queue = [...working.pendingMutations];

    for (const mut of queue) {
      if (!this.vaultKey || (expectedGen !== undefined && this.lockGeneration !== expectedGen)) {
        break;
      }

      if (mut.entityKind === "item") {
        if (mut.op === "create" && mut.localItem) {
          const wire = await encryptJsonWireRecord(
            mut.localItem,
            vaultKey,
            aadItem(vaultId, mut.localItem.id, mut.localItem.type),
          );
          const { item: serverEntity } = await this.api.createItem(vaultId, {
            id: mut.localItem.id,
            folderId: mut.localItem.folderId,
            type: mut.localItem.type,
            encryptedBlob: wire.encryptedBlob,
            nonce: wire.nonce,
          });
          const rec = await this.decryptSyncItem(serverEntity, vaultKey);
          working = {
            ...working,
            items: { ...working.items, [rec.item.id]: rec },
            pendingMutations: working.pendingMutations.filter(
              (m) => m.mutationId !== mut.mutationId,
            ),
          };
        } else if (mut.op === "update" && mut.localItem) {
          const wire = await encryptJsonWireRecord(
            mut.localItem,
            vaultKey,
            aadItem(vaultId, mut.localItem.id, mut.localItem.type),
          );
          try {
            const { item: serverEntity } = await this.api.updateItem(vaultId, mut.entityId, {
              folderId: mut.localItem.folderId,
              type: mut.localItem.type,
              encryptedBlob: wire.encryptedBlob,
              nonce: wire.nonce,
              baseRevision: Math.max(1, mut.baseRevision),
            });
            const rec = await this.decryptSyncItem(serverEntity, vaultKey);
            working = {
              ...working,
              items: { ...working.items, [rec.item.id]: rec },
              pendingMutations: working.pendingMutations.filter(
                (m) => m.mutationId !== mut.mutationId,
              ),
            };
          } catch (err) {
            if (err instanceof DesktopApiError && err.status === 409 && err.serverEntity) {
              const serverRec = await this.decryptSyncItem(
                err.serverEntity as SyncEntityItem,
                vaultKey,
              );
              working = resolveItemPushConflict(working, mut.localItem, serverRec).state;
            } else {
              throw err;
            }
          }
        } else if (mut.op === "delete") {
          try {
            const res = await this.api.deleteItem(
              vaultId,
              mut.entityId,
              Math.max(1, mut.baseRevision),
              Boolean(mut.permanent),
            );
            const nextItems = { ...working.items };
            if (res.purged) {
              delete nextItems[mut.entityId];
              await this.platform.storage.deleteEntity(vaultId, "item", mut.entityId);
            } else {
              nextItems[mut.entityId] = await this.decryptSyncItem(res.item, vaultKey);
            }
            working = {
              ...working,
              items: nextItems,
              pendingMutations: working.pendingMutations.filter(
                (m) => m.mutationId !== mut.mutationId,
              ),
            };
          } catch (err) {
            if (err instanceof DesktopApiError && err.status === 404) {
              const nextItems = { ...working.items };
              delete nextItems[mut.entityId];
              working = {
                ...working,
                items: nextItems,
                pendingMutations: working.pendingMutations.filter(
                  (m) => m.mutationId !== mut.mutationId,
                ),
              };
            } else if (err instanceof DesktopApiError && err.status === 409 && err.serverEntity) {
              const serverRec = await this.decryptSyncItem(
                err.serverEntity as SyncEntityItem,
                vaultKey,
              );
              working = {
                ...working,
                items: { ...working.items, [serverRec.item.id]: serverRec },
                pendingMutations: working.pendingMutations.filter(
                  (m) => m.mutationId !== mut.mutationId,
                ),
              };
            } else {
              throw err;
            }
          }
        }
      } else if (mut.entityKind === "folder") {
        if (mut.op === "create" && mut.localFolder) {
          const wire = await encryptJsonWireRecord(
            mut.localFolder,
            vaultKey,
            aadFolder(vaultId, mut.localFolder.id),
          );
          const { folder: serverEntity } = await this.api.createFolder(vaultId, {
            id: mut.localFolder.id,
            parentId: mut.localFolder.parentId,
            encryptedName: wire.encryptedBlob,
            nonce: wire.nonce,
          });
          const rec = await this.decryptSyncFolder(serverEntity, vaultKey);
          working = {
            ...working,
            folders: { ...working.folders, [rec.folder.id]: rec },
            pendingMutations: working.pendingMutations.filter(
              (m) => m.mutationId !== mut.mutationId,
            ),
          };
        } else if (mut.op === "update" && mut.localFolder) {
          const wire = await encryptJsonWireRecord(
            mut.localFolder,
            vaultKey,
            aadFolder(vaultId, mut.localFolder.id),
          );
          try {
            const { folder: serverEntity } = await this.api.updateFolder(vaultId, mut.entityId, {
              parentId: mut.localFolder.parentId,
              encryptedName: wire.encryptedBlob,
              nonce: wire.nonce,
              baseRevision: Math.max(1, mut.baseRevision),
            });
            const rec = await this.decryptSyncFolder(serverEntity, vaultKey);
            working = {
              ...working,
              folders: { ...working.folders, [rec.folder.id]: rec },
              pendingMutations: working.pendingMutations.filter(
                (m) => m.mutationId !== mut.mutationId,
              ),
            };
          } catch (err) {
            if (err instanceof DesktopApiError && err.status === 409 && err.serverEntity) {
              const serverRec = await this.decryptSyncFolder(
                err.serverEntity as SyncEntityFolder,
                vaultKey,
              );
              working = resolveFolderPushConflict(working, mut.localFolder, serverRec).state;
            } else {
              throw err;
            }
          }
        } else if (mut.op === "delete") {
          try {
            await this.api.deleteFolder(
              vaultId,
              mut.entityId,
              Math.max(1, mut.baseRevision),
              Boolean(mut.permanent),
            );
          } catch (err) {
            if (!(err instanceof DesktopApiError && err.status === 404)) {
              throw err;
            }
          }
          const nextFolders = { ...working.folders };
          delete nextFolders[mut.entityId];
          working = {
            ...working,
            folders: nextFolders,
            pendingMutations: working.pendingMutations.filter(
              (m) => m.mutationId !== mut.mutationId,
            ),
          };
        }
      } else if (mut.entityKind === "tag") {
        if (mut.op === "create" && mut.localTag) {
          const wire = await encryptJsonWireRecord(
            mut.localTag,
            vaultKey,
            aadTag(vaultId, mut.localTag.id),
          );
          const { tag: serverEntity } = await this.api.createTag(vaultId, {
            id: mut.localTag.id,
            encryptedName: wire.encryptedBlob,
            nonce: wire.nonce,
          });
          const rec = await this.decryptSyncTag(serverEntity, vaultKey);
          working = {
            ...working,
            tags: { ...working.tags, [rec.tag.id]: rec },
            pendingMutations: working.pendingMutations.filter(
              (m) => m.mutationId !== mut.mutationId,
            ),
          };
        } else if (mut.op === "update" && mut.localTag) {
          const wire = await encryptJsonWireRecord(
            mut.localTag,
            vaultKey,
            aadTag(vaultId, mut.localTag.id),
          );
          try {
            const { tag: serverEntity } = await this.api.updateTag(vaultId, mut.entityId, {
              encryptedName: wire.encryptedBlob,
              nonce: wire.nonce,
              baseRevision: Math.max(1, mut.baseRevision),
            });
            const rec = await this.decryptSyncTag(serverEntity, vaultKey);
            working = {
              ...working,
              tags: { ...working.tags, [rec.tag.id]: rec },
              pendingMutations: working.pendingMutations.filter(
                (m) => m.mutationId !== mut.mutationId,
              ),
            };
          } catch (err) {
            if (err instanceof DesktopApiError && err.status === 409 && err.serverEntity) {
              const serverRec = await this.decryptSyncTag(
                err.serverEntity as SyncEntityTag,
                vaultKey,
              );
              working = resolveTagPushConflict(working, mut.localTag, serverRec).state;
            } else {
              throw err;
            }
          }
        } else if (mut.op === "delete") {
          try {
            await this.api.deleteTag(
              vaultId,
              mut.entityId,
              Math.max(1, mut.baseRevision),
              Boolean(mut.permanent),
            );
          } catch (err) {
            if (!(err instanceof DesktopApiError && err.status === 404)) {
              throw err;
            }
          }
          const nextTags = { ...working.tags };
          delete nextTags[mut.entityId];
          working = {
            ...working,
            tags: nextTags,
            pendingMutations: working.pendingMutations.filter(
              (m) => m.mutationId !== mut.mutationId,
            ),
          };
        }
      }
    }

    return working;
  }

  private async runSyncInternal(): Promise<void> {
    const startGen = this.lockGeneration;
    const vaultKey = this.vaultKey;
    const meta = this.accountMeta;
    if (!vaultKey || !meta) return;

    const workingKey = new Uint8Array(vaultKey);
    const isAborted = () => this.vaultKey === null || this.lockGeneration !== startGen;

    this.isSyncing = true;
    this.emit();

    try {
      const vaultId = meta.personalVaultId;
      const savedCursor =
        (await this.platform.storage.loadMetadata<number>(`${METADATA_CURSOR_PREFIX}${vaultId}`)) ??
        0;
      if (isAborted()) return;

      const encryptedPending = await this.platform.storage.loadPendingMutations(vaultId);
      if (isAborted()) return;
      const processedMutationIds = new Set(encryptedPending.map((m) => m.mutationId));
      const decryptedPending = await Promise.all(
        encryptedPending.map((m) => this.decryptPendingMutation(m, workingKey)),
      );
      if (isAborted()) return;

      let state = this.buildLocalVaultState(savedCursor, decryptedPending);

      if (state.pendingMutations.length > 0) {
        state = await this.pushPendingQueue(vaultId, workingKey, state, startGen);
        if (isAborted()) return;
        for (const m of state.pendingMutations) {
          processedMutationIds.add(m.mutationId);
        }
        await this.persistVaultState(
          vaultId,
          state,
          workingKey,
          undefined,
          processedMutationIds,
          startGen,
        );
        if (isAborted()) return;
        this.emit();
      }

      let hasMore = true;
      while (hasMore && !isAborted()) {
        const pullRes = await this.api.sync(vaultId, state.lastSyncCursor);
        if (isAborted()) return;
        const [pulledItems, pulledFolders, pulledTags] = await Promise.all([
          Promise.all(pullRes.items.map((it) => this.decryptSyncItem(it, workingKey))),
          Promise.all(pullRes.folders.map((fl) => this.decryptSyncFolder(fl, workingKey))),
          Promise.all(pullRes.tags.map((tg) => this.decryptSyncTag(tg, workingKey))),
        ]);
        if (isAborted()) return;

        const reconciled = reconcileSyncPull(state, {
          nextCursor: pullRes.nextCursor,
          items: pulledItems,
          folders: pulledFolders,
          tags: pulledTags,
          purgedIds: pullRes.purgedIds,
        });

        state = reconciled.state;
        for (const m of state.pendingMutations) {
          processedMutationIds.add(m.mutationId);
        }
        await this.persistVaultState(
          vaultId,
          state,
          workingKey,
          pullRes.purgedIds,
          processedMutationIds,
          startGen,
        );
        if (isAborted()) return;

        if (pullRes.keys && this.accountMeta) {
          this.accountMeta = {
            ...this.accountMeta,
            keys: pullRes.keys,
            vault: pullRes.vault,
            updatedAt: new Date().toISOString(),
          };
          await this.platform.storage.saveAccountMeta(this.accountMeta);
          if (isAborted()) return;
        }

        hasMore = pullRes.hasMore;
      }

      if (state.pendingMutations.length > 0 && !isAborted()) {
        state = await this.pushPendingQueue(vaultId, workingKey, state, startGen);
        if (isAborted()) return;
        for (const m of state.pendingMutations) {
          processedMutationIds.add(m.mutationId);
        }
        await this.persistVaultState(
          vaultId,
          state,
          workingKey,
          undefined,
          processedMutationIds,
          startGen,
        );
      }

      if (!isAborted()) {
        this.emit();
      }
    } finally {
      zeroize(workingKey);
    }
  }
}

export function useDesktopVaultController(
  controller: DesktopVaultController,
): DesktopVaultSnapshot {
  const [snapshot, setSnapshot] = useState<DesktopVaultSnapshot>(() => controller.getSnapshot());

  useEffect(() => {
    setSnapshot(controller.getSnapshot());
    return controller.subscribe(() => {
      setSnapshot(controller.getSnapshot());
    });
  }, [controller]);

  return snapshot;
}
