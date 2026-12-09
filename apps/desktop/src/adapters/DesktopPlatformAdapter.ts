import {
  computeSha256Hex,
  type BiometricsAdapter,
  type CachedEntityKind,
  type CachedUserAccountMeta,
  type ClipboardAdapter,
  type ClipboardStatus,
  type EncryptedCachedEntity,
  type EncryptedPendingMutation,
  type EncryptedStorageAdapter,
  type FaviconAdapter,
  type PlatformAdapter,
  type ScreenCaptureProtectionAdapter,
} from "@vaultkey/ui";
import type { DesktopApiClient } from "../api/desktopClient.js";
import type { TauriBridge } from "../tauri/bridge.js";

export class DesktopSqliteStorage implements EncryptedStorageAdapter {
  private readonly bridge: TauriBridge;

  constructor(bridge: TauriBridge) {
    this.bridge = bridge;
  }

  public async saveAccountMeta(meta: CachedUserAccountMeta): Promise<void> {
    await this.bridge.invoke("db_save_account_meta", { meta });
  }

  public async loadAccountMeta(): Promise<CachedUserAccountMeta | null> {
    return this.bridge.invoke<CachedUserAccountMeta | null>("db_load_account_meta");
  }

  public async saveEntity(entity: EncryptedCachedEntity): Promise<void> {
    await this.bridge.invoke("db_save_entities", { entities: [entity] });
  }

  public async saveEntities(entities: EncryptedCachedEntity[]): Promise<void> {
    if (entities.length === 0) return;
    await this.bridge.invoke("db_save_entities", { entities });
  }

  public async loadEntities(vaultId: string): Promise<EncryptedCachedEntity[]> {
    return this.bridge.invoke<EncryptedCachedEntity[]>("db_load_entities", { vaultId });
  }

  public async deleteEntity(
    vaultId: string,
    entityKind: CachedEntityKind,
    id: string,
  ): Promise<void> {
    await this.bridge.invoke("db_delete_entity", { vaultId, entityKind, id });
  }

  public async savePendingMutation(mutation: EncryptedPendingMutation): Promise<void> {
    await this.bridge.invoke("db_save_pending_mutation", { mutation });
  }

  public async loadPendingMutations(vaultId: string): Promise<EncryptedPendingMutation[]> {
    return this.bridge.invoke<EncryptedPendingMutation[]>("db_load_pending_mutations", {
      vaultId,
    });
  }

  public async removePendingMutation(mutationId: string): Promise<void> {
    await this.bridge.invoke("db_remove_pending_mutation", { mutationId });
  }

  public async replacePendingMutations(
    vaultId: string,
    mutations: EncryptedPendingMutation[],
  ): Promise<void> {
    await this.bridge.invoke("db_replace_pending_mutations", { vaultId, mutations });
  }

  public async saveMetadata<T>(key: string, value: T): Promise<void> {
    await this.bridge.invoke("db_save_setting", {
      key,
      valueJson: JSON.stringify(value),
    });
  }

  public async loadMetadata<T>(key: string): Promise<T | null> {
    const raw = await this.bridge.invoke<string | null>("db_load_setting", { key });
    if (raw === null || raw === undefined) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  public async clearVaultData(): Promise<void> {
    await this.bridge.invoke("db_clear_vault_data");
  }

  public async clearAll(): Promise<void> {
    await this.bridge.invoke("db_clear_all");
  }
}

export class DesktopClipboardAdapter implements ClipboardAdapter {
  private readonly bridge: TauriBridge;
  private lastCopiedSecretDigest: string | null = null;
  private remainingSeconds = 0;
  private clearTimer: ReturnType<typeof setTimeout> | null = null;
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<(status: ClipboardStatus) => void>();

  constructor(bridge: TauriBridge) {
    this.bridge = bridge;
  }

  private emit(): void {
    const snapshot = this.getStatus();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private stopTimers(): void {
    if (this.clearTimer) {
      clearTimeout(this.clearTimer);
      this.clearTimer = null;
    }
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
  }

  public getStatus(): ClipboardStatus {
    return {
      active: this.lastCopiedSecretDigest !== null && this.remainingSeconds > 0,
      remainingSeconds: this.remainingSeconds,
      digest: this.lastCopiedSecretDigest,
    };
  }

  public subscribe(listener: (status: ClipboardStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async copySecret(text: string, timeoutSeconds: number): Promise<void> {
    this.stopTimers();

    let digest: string;
    try {
      digest = await this.bridge.invoke<string>("clipboard_copy_secret", { text });
    } catch {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      digest = await computeSha256Hex(text);
    }

    this.lastCopiedSecretDigest = digest;
    const safeTimeout = Math.max(1, Math.floor(timeoutSeconds));
    this.remainingSeconds = safeTimeout;
    this.emit();

    this.tickInterval = setInterval(() => {
      if (this.remainingSeconds > 1) {
        this.remainingSeconds -= 1;
        this.emit();
      }
    }, 1000);

    this.clearTimer = setTimeout(() => {
      void this.clearIfUnchanged(digest);
    }, safeTimeout * 1000);
  }

  public async clearIfUnchanged(expectedDigest?: string): Promise<boolean> {
    const targetDigest = expectedDigest ?? this.lastCopiedSecretDigest;
    this.stopTimers();
    this.remainingSeconds = 0;

    if (!targetDigest) {
      this.lastCopiedSecretDigest = null;
      this.emit();
      return false;
    }

    this.lastCopiedSecretDigest = null;
    this.emit();

    try {
      return await this.bridge.invoke<boolean>("clipboard_clear_if_unchanged", {
        expectedDigest: targetDigest,
      });
    } catch {
      return false;
    }
  }
}

export class DesktopBiometricsAdapter implements BiometricsAdapter {
  private readonly bridge: TauriBridge;

  constructor(bridge: TauriBridge) {
    this.bridge = bridge;
  }

  public async isAvailable(): Promise<boolean> {
    try {
      return await this.bridge.invoke<boolean>("hello_is_available");
    } catch {
      return false;
    }
  }

  public async isEnabled(): Promise<boolean> {
    try {
      return await this.bridge.invoke<boolean>("hello_is_enabled");
    } catch {
      return false;
    }
  }

  public async requiresMasterPasswordOnLaunch(): Promise<boolean> {
    try {
      return await this.bridge.invoke<boolean>("hello_requires_master_password");
    } catch {
      return true;
    }
  }

  public async markMasterUnlocked(): Promise<void> {
    await this.bridge.invoke("hello_mark_master_unlocked");
  }

  public async enable(vaultKey: Uint8Array): Promise<void> {
    const payload = Array.from(vaultKey);
    try {
      await this.bridge.invoke("hello_enable_quick_unlock", { vaultKey: payload });
    } finally {
      payload.fill(0);
    }
  }

  public async disable(): Promise<void> {
    await this.bridge.invoke("hello_disable_quick_unlock");
  }

  public async unlock(): Promise<Uint8Array | null> {
    try {
      const bytes = await this.bridge.invoke<number[]>("hello_quick_unlock", {
        prompt: "Unlock your VaultKey vault",
      });
      const out = new Uint8Array(bytes);
      bytes.fill(0);
      return out;
    } catch {
      return null;
    }
  }
}

export class DesktopScreenCaptureAdapter implements ScreenCaptureProtectionAdapter {
  private readonly bridge: TauriBridge;

  constructor(bridge: TauriBridge) {
    this.bridge = bridge;
  }

  public isSupported(): boolean {
    return true;
  }

  public async isEnabled(): Promise<boolean> {
    try {
      return await this.bridge.invoke<boolean>("window_get_screen_capture_protection");
    } catch {
      return false;
    }
  }

  public async setEnabled(enabled: boolean): Promise<void> {
    await this.bridge.invoke("window_set_screen_capture_protection", { enabled });
  }
}

export class DesktopFaviconAdapter implements FaviconAdapter {
  private readonly apiClient: DesktopApiClient;
  private readonly bridge: TauriBridge;
  private readonly cache = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<string | null>>();
  private readonly hydrationPromise: Promise<void>;

  constructor(apiClient: DesktopApiClient, bridge: TauriBridge) {
    this.apiClient = apiClient;
    this.bridge = bridge;
    this.hydrationPromise = this.hydrateFromSqlite();
  }

  private normalizeDomain(domain: string): string {
    return domain
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  }

  private async hydrateFromSqlite(): Promise<void> {
    try {
      const saved = await this.bridge.invoke<Record<string, string>>("favicon_load_all");
      if (saved && typeof saved === "object") {
        for (const [domain, dataUrl] of Object.entries(saved)) {
          if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
            this.cache.set(this.normalizeDomain(domain), dataUrl);
          }
        }
      }
    } catch {
      // Non-Tauri or test environment without favicon_load_all
    }
  }

  public getCachedFaviconUrl(domain: string): string | null {
    const normalized = this.normalizeDomain(domain);
    if (!normalized) return null;
    return this.cache.get(normalized) ?? null;
  }

  public async fetchFaviconUrl(domain: string): Promise<string | null> {
    const normalized = this.normalizeDomain(domain);
    if (!normalized) return null;

    const immediate = this.cache.get(normalized);
    if (immediate) {
      return immediate;
    }

    const existingPromise = this.inflight.get(normalized);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async () => {
      await this.hydrationPromise;
      const hydrated = this.cache.get(normalized);
      if (hydrated) {
        return hydrated;
      }

      // 1. Native Rust fetcher: downloads once via HTTPS and saves permanently to SQLite
      try {
        const permanentDataUrl = await this.bridge.invoke<string | null>(
          "favicon_fetch_permanent",
          { domain: normalized },
        );
        if (permanentDataUrl && permanentDataUrl.startsWith("data:image/")) {
          this.cache.set(normalized, permanentDataUrl);
          return permanentDataUrl;
        }
      } catch {
        // Fall through if running in non-Tauri / mock environment
      }

      // 2. Fallback: optional sync backend blob
      if (this.apiClient.getAccessToken()) {
        try {
          const blob = await this.apiClient.fetchFaviconBlob(normalized);
          if (blob && blob.size > 0) {
            const objectUrl = URL.createObjectURL(blob);
            this.cache.set(normalized, objectUrl);
            return objectUrl;
          }
        } catch {
          // Fall through to direct HTTPS URL
        }
      }

      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(normalized)}&sz=64`;
    })().finally(() => {
      this.inflight.delete(normalized);
    });

    this.inflight.set(normalized, promise);
    return promise;
  }

  public revokeAll(): void {
    // Only revoke temporary blob: URLs; permanent SQLite data:image/ logos remain cached
    for (const [domain, url] of this.cache.entries()) {
      if (url.startsWith("blob:")) {
        URL.revokeObjectURL(url);
        this.cache.delete(domain);
      }
    }
    this.inflight.clear();
  }
}

export interface DesktopPlatformAdapter extends PlatformAdapter {
  readonly biometrics: DesktopBiometricsAdapter;
  readonly screenCaptureProtection: DesktopScreenCaptureAdapter;
}

export function createDesktopPlatformAdapter(
  apiClient: DesktopApiClient,
  bridge: TauriBridge,
  deviceInfo?: { deviceName?: string; platformName?: string },
): DesktopPlatformAdapter {
  return {
    clientType: "desktop",
    deviceName: deviceInfo?.deviceName ?? "VaultKey Desktop (Windows)",
    platformName: deviceInfo?.platformName ?? "windows",
    clipboard: new DesktopClipboardAdapter(bridge),
    storage: new DesktopSqliteStorage(bridge),
    favicon: new DesktopFaviconAdapter(apiClient, bridge),
    biometrics: new DesktopBiometricsAdapter(bridge),
    screenCaptureProtection: new DesktopScreenCaptureAdapter(bridge),
    onSystemLock(listener: () => void): () => void {
      let unlistenFn: (() => void) | null = null;
      let disposed = false;

      void bridge
        .listen<string>("vault://system-lock", () => {
          listener();
        })
        .then((unlisten) => {
          if (disposed) {
            unlisten();
          } else {
            unlistenFn = unlisten;
          }
        })
        .catch(() => {
          // Non-Tauri test environment
        });

      return () => {
        disposed = true;
        unlistenFn?.();
        unlistenFn = null;
      };
    },
  };
}
