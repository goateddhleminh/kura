import { fromBase64Url, toBase64Url } from "@vaultkey/core";
import {
  computeSha256Hex,
  type CachedEntityKind,
  type CachedUserAccountMeta,
  type ClipboardAdapter,
  type ClipboardStatus,
  type EncryptedCachedEntity,
  type EncryptedPendingMutation,
  type EncryptedStorageAdapter,
  type FaviconAdapter,
  type PlatformAdapter,
  type WebAuthnAdapter,
} from "@vaultkey/ui";
import type { VaultKeyApiClient } from "../api/client.js";

export const WEB_CACHE_DB_NAME = "vk-web-cache";
export const WEB_CACHE_DB_VERSION = 1;

const STORE_ACCOUNT = "accountMeta";
const STORE_ENTITIES = "entities";
const STORE_PENDING = "pendingMutations";
const STORE_METADATA = "metadata";

export interface ClipboardNavigatorLike {
  writeText(text: string): Promise<void>;
  readText?: () => Promise<string>;
}

function entityKey(vaultId: string, entityKind: CachedEntityKind, id: string): string {
  return `${vaultId}:${entityKind}:${id}`;
}

export function openVaultKeyDb(dbName = WEB_CACHE_DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(dbName, WEB_CACHE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ACCOUNT)) {
        db.createObjectStore(STORE_ACCOUNT);
      }
      if (!db.objectStoreNames.contains(STORE_ENTITIES)) {
        const entitiesStore = db.createObjectStore(STORE_ENTITIES, { keyPath: "_pk" });
        entitiesStore.createIndex("by_vault", "vaultId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING)) {
        const pendingStore = db.createObjectStore(STORE_PENDING, {
          keyPath: "mutationId",
        });
        pendingStore.createIndex("by_vault", "vaultId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_METADATA)) {
        db.createObjectStore(STORE_METADATA);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class IndexedDbCiphertextStorage implements EncryptedStorageAdapter {
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = WEB_CACHE_DB_NAME) {
    this.dbName = dbName;
  }

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openVaultKeyDb(this.dbName);
    }
    return this.dbPromise;
  }

  public async saveAccountMeta(meta: CachedUserAccountMeta): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ACCOUNT, "readwrite");
    tx.objectStore(STORE_ACCOUNT).put(meta, "current");
    await txDone(tx);
  }

  public async loadAccountMeta(): Promise<CachedUserAccountMeta | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ACCOUNT, "readonly");
    const result = await idbReq(
      tx.objectStore(STORE_ACCOUNT).get("current") as IDBRequest<CachedUserAccountMeta | undefined>,
    );
    return result ?? null;
  }

  public async saveEntity(entity: EncryptedCachedEntity): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ENTITIES, "readwrite");
    tx.objectStore(STORE_ENTITIES).put({
      ...entity,
      _pk: entityKey(entity.vaultId, entity.entityKind, entity.id),
    });
    await txDone(tx);
  }

  public async saveEntities(entities: EncryptedCachedEntity[]): Promise<void> {
    if (entities.length === 0) return;
    const db = await this.getDb();
    const tx = db.transaction(STORE_ENTITIES, "readwrite");
    const store = tx.objectStore(STORE_ENTITIES);
    for (const entity of entities) {
      store.put({
        ...entity,
        _pk: entityKey(entity.vaultId, entity.entityKind, entity.id),
      });
    }
    await txDone(tx);
  }

  public async loadEntities(vaultId: string): Promise<EncryptedCachedEntity[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ENTITIES, "readonly");
    const index = tx.objectStore(STORE_ENTITIES).index("by_vault");
    const rows = await idbReq(
      index.getAll(vaultId) as IDBRequest<Array<EncryptedCachedEntity & { _pk?: string }>>,
    );
    return rows.map(({ _pk: _ignored, ...rest }) => rest);
  }

  public async deleteEntity(
    vaultId: string,
    entityKind: CachedEntityKind,
    id: string,
  ): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ENTITIES, "readwrite");
    tx.objectStore(STORE_ENTITIES).delete(entityKey(vaultId, entityKind, id));
    await txDone(tx);
  }

  public async savePendingMutation(mutation: EncryptedPendingMutation): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PENDING, "readwrite");
    tx.objectStore(STORE_PENDING).put(mutation);
    await txDone(tx);
  }

  public async loadPendingMutations(vaultId: string): Promise<EncryptedPendingMutation[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PENDING, "readonly");
    const index = tx.objectStore(STORE_PENDING).index("by_vault");
    const rows = await idbReq(index.getAll(vaultId) as IDBRequest<EncryptedPendingMutation[]>);
    return rows.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }

  public async removePendingMutation(mutationId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PENDING, "readwrite");
    tx.objectStore(STORE_PENDING).delete(mutationId);
    await txDone(tx);
  }

  public async replacePendingMutations(
    vaultId: string,
    mutations: EncryptedPendingMutation[],
  ): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PENDING, "readwrite");
    const store = tx.objectStore(STORE_PENDING);
    const existing = await idbReq(
      store.index("by_vault").getAll(vaultId) as IDBRequest<EncryptedPendingMutation[]>,
    );
    for (const row of existing) {
      store.delete(row.mutationId);
    }
    for (const mut of mutations) {
      store.put(mut);
    }
    await txDone(tx);
  }

  public async saveMetadata<T>(key: string, value: T): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_METADATA, "readwrite");
    tx.objectStore(STORE_METADATA).put(value, key);
    await txDone(tx);
  }

  public async loadMetadata<T>(key: string): Promise<T | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_METADATA, "readonly");
    const result = await idbReq(
      tx.objectStore(STORE_METADATA).get(key) as IDBRequest<T | undefined>,
    );
    return result ?? null;
  }

  public async clearVaultData(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORE_ENTITIES, STORE_PENDING], "readwrite");
    tx.objectStore(STORE_ENTITIES).clear();
    tx.objectStore(STORE_PENDING).clear();
    await txDone(tx);
  }

  public async clearAll(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(
      [STORE_ACCOUNT, STORE_ENTITIES, STORE_PENDING, STORE_METADATA],
      "readwrite",
    );
    tx.objectStore(STORE_ACCOUNT).clear();
    tx.objectStore(STORE_ENTITIES).clear();
    tx.objectStore(STORE_PENDING).clear();
    tx.objectStore(STORE_METADATA).clear();
    await txDone(tx);
  }
}

export class WebClipboardAdapter implements ClipboardAdapter {
  private lastCopiedSecretDigest: string | null = null;
  private remainingSeconds = 0;
  private clearTimer: ReturnType<typeof setTimeout> | null = null;
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<(status: ClipboardStatus) => void>();
  private readonly clipboardProvider: () => ClipboardNavigatorLike | undefined;

  constructor(clipboardProvider?: () => ClipboardNavigatorLike | undefined) {
    this.clipboardProvider =
      clipboardProvider ??
      (() => (typeof navigator !== "undefined" ? navigator.clipboard : undefined));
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
    const cb = this.clipboardProvider();
    if (!cb) return;

    this.stopTimers();
    await cb.writeText(text);
    const digest = await computeSha256Hex(text);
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

    const cb = this.clipboardProvider();
    this.lastCopiedSecretDigest = null;
    this.emit();

    if (!cb) return false;

    try {
      if (typeof cb.readText === "function") {
        const currentText = await cb.readText();
        const currentDigest = await computeSha256Hex(currentText);
        if (currentDigest !== targetDigest) {
          return false;
        }
      }
      await cb.writeText("");
      return true;
    } catch {
      // readText denied or unavailable -> safely clear since policy triggered on an active VaultKey copy
      try {
        await cb.writeText("");
        return true;
      } catch {
        return false;
      }
    }
  }
}

export class WebFaviconAdapter implements FaviconAdapter {
  private readonly apiClient: VaultKeyApiClient;
  private readonly cache = new Map<string, string | null>();
  private readonly inflight = new Map<string, Promise<string | null>>();

  constructor(apiClient: VaultKeyApiClient) {
    this.apiClient = apiClient;
  }

  public async fetchFaviconUrl(domain: string): Promise<string | null> {
    const normalized = domain.trim().toLowerCase();
    if (!normalized) return null;

    if (this.cache.has(normalized)) {
      return this.cache.get(normalized) ?? null;
    }

    const existingPromise = this.inflight.get(normalized);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async () => {
      const blob = await this.apiClient.fetchFaviconBlob(normalized);
      if (!blob || blob.size === 0) {
        this.cache.set(normalized, null);
        return null;
      }
      const objectUrl = URL.createObjectURL(blob);
      this.cache.set(normalized, objectUrl);
      return objectUrl;
    })().finally(() => {
      this.inflight.delete(normalized);
    });

    this.inflight.set(normalized, promise);
    return promise;
  }

  public revokeAll(): void {
    for (const url of this.cache.values()) {
      if (url) {
        URL.revokeObjectURL(url);
      }
    }
    this.cache.clear();
    this.inflight.clear();
  }
}

function toBuffer(val: unknown): ArrayBuffer {
  if (typeof val === "string") {
    const bytes = fromBase64Url(val);
    const out = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(out).set(bytes);
    return out;
  }
  if (val instanceof ArrayBuffer) {
    return val;
  }
  if (ArrayBuffer.isView(val)) {
    const out = new ArrayBuffer(val.byteLength);
    new Uint8Array(out).set(new Uint8Array(val.buffer, val.byteOffset, val.byteLength));
    return out;
  }
  throw new Error("Invalid WebAuthn binary field");
}

function bufferToBase64Url(val: unknown): string {
  if (typeof val === "string") return val;
  if (val instanceof ArrayBuffer) return toBase64Url(new Uint8Array(val));
  if (ArrayBuffer.isView(val)) {
    return toBase64Url(new Uint8Array(val.buffer, val.byteOffset, val.byteLength));
  }
  return "";
}

export function createWebAuthnAdapter(): WebAuthnAdapter {
  return {
    isSupported(): boolean {
      return (
        typeof window !== "undefined" &&
        typeof window.PublicKeyCredential !== "undefined" &&
        typeof navigator !== "undefined" &&
        Boolean(navigator.credentials)
      );
    },
    async createCredential(options: Record<string, unknown>): Promise<Record<string, unknown>> {
      const userObj = (options["user"] as Record<string, unknown> | undefined) ?? {};
      const exclude: PublicKeyCredentialDescriptor[] | undefined = Array.isArray(
        options["excludeCredentials"],
      )
        ? (options["excludeCredentials"] as Array<Record<string, unknown>>).map((c) => ({
            type: (c["type"] as PublicKeyCredentialType | undefined) ?? "public-key",
            id: toBuffer(c["id"]),
            ...(Array.isArray(c["transports"])
              ? { transports: c["transports"] as AuthenticatorTransport[] }
              : {}),
          }))
        : undefined;

      const publicKey: PublicKeyCredentialCreationOptions = {
        ...(options as unknown as PublicKeyCredentialCreationOptions),
        challenge: toBuffer(options["challenge"]),
        user: {
          ...(userObj as unknown as PublicKeyCredentialUserEntity),
          id: toBuffer(userObj["id"]),
        },
        ...(exclude ? { excludeCredentials: exclude } : {}),
      };

      const cred = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential | null;
      if (!cred) {
        throw new Error("WebAuthn registration was cancelled.");
      }

      const resp = cred.response as AuthenticatorAttestationResponse & {
        getTransports?: () => string[];
      };
      return {
        id: cred.id,
        rawId: bufferToBase64Url(cred.rawId),
        type: cred.type,
        authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
        clientExtensionResults:
          typeof cred.getClientExtensionResults === "function"
            ? cred.getClientExtensionResults()
            : {},
        response: {
          clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
          attestationObject: bufferToBase64Url(resp.attestationObject),
          transports: typeof resp.getTransports === "function" ? resp.getTransports() : undefined,
        },
      };
    },
    async getAssertion(options: Record<string, unknown>): Promise<Record<string, unknown>> {
      const allow: PublicKeyCredentialDescriptor[] | undefined = Array.isArray(
        options["allowCredentials"],
      )
        ? (options["allowCredentials"] as Array<Record<string, unknown>>).map((c) => ({
            type: (c["type"] as PublicKeyCredentialType | undefined) ?? "public-key",
            id: toBuffer(c["id"]),
            ...(Array.isArray(c["transports"])
              ? { transports: c["transports"] as AuthenticatorTransport[] }
              : {}),
          }))
        : undefined;

      const publicKey: PublicKeyCredentialRequestOptions = {
        ...(options as unknown as PublicKeyCredentialRequestOptions),
        challenge: toBuffer(options["challenge"]),
        ...(allow ? { allowCredentials: allow } : {}),
      };

      const assertion = (await navigator.credentials.get({
        publicKey,
      })) as PublicKeyCredential | null;
      if (!assertion) {
        throw new Error("WebAuthn verification was cancelled.");
      }

      const resp = assertion.response as AuthenticatorAssertionResponse;
      return {
        id: assertion.id,
        rawId: bufferToBase64Url(assertion.rawId),
        type: assertion.type,
        authenticatorAttachment: assertion.authenticatorAttachment ?? undefined,
        clientExtensionResults:
          typeof assertion.getClientExtensionResults === "function"
            ? assertion.getClientExtensionResults()
            : {},
        response: {
          clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
          authenticatorData: bufferToBase64Url(resp.authenticatorData),
          signature: bufferToBase64Url(resp.signature),
          userHandle: resp.userHandle ? bufferToBase64Url(resp.userHandle) : undefined,
        },
      };
    },
  };
}

export function createWebPlatformAdapter(
  apiClient: VaultKeyApiClient,
  options?: {
    dbName?: string;
    clipboardProvider?: () => ClipboardNavigatorLike | undefined;
  },
): PlatformAdapter {
  return {
    clientType: "web",
    deviceName:
      typeof navigator !== "undefined" && navigator.userAgent
        ? navigator.userAgent.slice(0, 64)
        : "Web Browser",
    platformName: "web",
    clipboard: new WebClipboardAdapter(options?.clipboardProvider),
    storage: new IndexedDbCiphertextStorage(options?.dbName),
    favicon: new WebFaviconAdapter(apiClient),
    webauthn: createWebAuthnAdapter(),
  };
}
