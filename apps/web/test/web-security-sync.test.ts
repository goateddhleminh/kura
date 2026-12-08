import "fake-indexeddb/auto";
import {
  aadFolder,
  aadItem,
  aadTag,
  decryptJsonWireRecord,
  encryptJsonWireRecord,
  generateVaultKey,
  toBase64Url,
  type LoginItem,
  type SyncEntityItem,
  type SyncResponse,
} from "@vaultkey/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WebClipboardAdapter,
  createWebPlatformAdapter,
  openVaultKeyDb,
  type ClipboardNavigatorLike,
} from "../src/adapters/WebPlatformAdapter.js";
import { ApiError, VaultKeyApiClient } from "../src/api/client.js";
import { VaultController } from "../src/state/vaultStore.js";

function makeAccountMeta(vaultId: string) {
  return {
    status: "authenticated" as const,
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "alice@example.com",
      locale: "en",
    },
    personalVaultId: vaultId,
    keys: {
      kdfAlgorithm: "argon2id" as const,
      kdfMemoryKiB: 65536,
      kdfIterations: 3,
      kdfParallelism: 1 as const,
      salt: "AAAAAAAAAAAAAAAAAAAAAA",
      wrappedVaultKey: JSON.stringify({
        v: 1,
        alg: "xchacha20poly1305",
        nonce: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        ciphertext: "BBBB",
      }),
      wrappedVaultKeyByRecovery: null,
      publicKey: "CCCC",
      wrappedPrivateKey: JSON.stringify({
        v: 1,
        alg: "xchacha20poly1305",
        nonce: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        ciphertext: "DDDD",
      }),
      keyVersion: 1,
    },
    session: {
      id: "22222222-2222-4222-8222-222222222222",
      deviceName: "Vitest",
      deviceType: "web" as const,
      platform: "web",
      lastActiveAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      current: true,
    },
    accessToken: "mock-access-token",
  };
}

function readAllFromStore(db: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(req.error);
  });
}

describe("Web Security Controls, IndexedDB Invariant & Sync Conflicts", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis.navigator, "onLine", {
      value: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("zeroizes VaultKey buffer and wipes decrypted items on idle auto-lock", async () => {
    const vaultId = "33333333-3333-4333-8333-333333333333";
    const dbName = `vk-test-autolock-${Date.now()}`;
    const api = new VaultKeyApiClient({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
    });
    api.setAccessToken("mock-token");

    let clipboardValue = "";
    const platform = createWebPlatformAdapter(api, {
      dbName,
      clipboardProvider: () => ({
        writeText: async (text: string) => {
          clipboardValue = text;
        },
        readText: async () => clipboardValue,
      }),
    });

    const controller = new VaultController(api, platform);
    await controller.initialize();
    await controller.updateSettings({ autoLockMinutes: 5 });

    const vaultKey = generateVaultKey();
    const keySnapshotBefore = new Uint8Array(vaultKey);
    expect(keySnapshotBefore.some((b) => b !== 0)).toBe(true);

    // Offline while creating item so sync doesn't run
    Object.defineProperty(globalThis.navigator, "onLine", { value: false, configurable: true });
    window.dispatchEvent(new Event("offline"));
    await controller.handleAuthenticated(makeAccountMeta(vaultId), vaultKey);

    const nowIso = new Date().toISOString();
    const item: LoginItem = {
      id: "44444444-4444-4444-8444-444444444444",
      vaultId,
      folderId: null,
      tagIds: [],
      name: "Work Portal",
      favorite: false,
      note: "secret note",
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      type: "login",
      username: "user@work.test",
      password: "Password123!",
      urls: ["https://work.test"],
    };
    await controller.saveItem(item, true);
    expect(controller.getSnapshot().items).toHaveLength(1);
    expect(controller.hasVaultKeyInMemory()).toBe(true);

    // Trigger idle auto-lock after 5+ minutes
    controller.checkAutoLockIdle(Date.now() + 5 * 60_000 + 100);
    await vi.waitFor(() => {
      expect(controller.getSnapshot().authState).toBe("locked");
    });

    expect(controller.hasVaultKeyInMemory()).toBe(false);
    expect(controller.getSnapshot().items).toHaveLength(0);
    // Original Uint8Array passed into handleAuthenticated was zeroized in place
    expect(vaultKey.every((b) => b === 0)).toBe(true);

    controller.dispose();
  });

  it("clears clipboard only when SHA-256 digest still matches, and preserves unrelated copies", async () => {
    vi.useFakeTimers();
    let clipboardText = "";
    let throwOnRead = false;
    const mockClipboard: ClipboardNavigatorLike = {
      writeText: async (text: string) => {
        clipboardText = text;
      },
      readText: async () => {
        if (throwOnRead) {
          throw new Error("Clipboard read denied");
        }
        return clipboardText;
      },
    };

    const adapter = new WebClipboardAdapter(() => mockClipboard);

    // 1. Copy secret and let timeout expire while unchanged -> cleared
    await adapter.copySecret("MyVaultSecret#1", 30);
    expect(clipboardText).toBe("MyVaultSecret#1");
    expect(adapter.getStatus().active).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => {
      expect(clipboardText).toBe("");
    });
    expect(adapter.getStatus().active).toBe(false);

    // 2. Copy secret, then user copies unrelated text -> timeout does NOT clear user's text
    await adapter.copySecret("MyVaultSecret#2", 30);
    expect(clipboardText).toBe("MyVaultSecret#2");
    clipboardText = "UserCopiedSomethingElse";

    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => {
      expect(adapter.getStatus().active).toBe(false);
    });
    expect(clipboardText).toBe("UserCopiedSomethingElse");

    // 3. readText permission denied -> clears safely when policy triggers
    throwOnRead = true;
    await adapter.copySecret("MyVaultSecret#3", 30);
    expect(clipboardText).toBe("MyVaultSecret#3");
    const cleared = await adapter.clearIfUnchanged();
    expect(cleared).toBe(true);
    expect(clipboardText).toBe("");
    expect(adapter.getStatus().digest).toBeNull();
  });

  it("enforces IndexedDB ciphertext-only invariant across all object stores", async () => {
    const vaultId = "55555555-5555-4555-8555-555555555555";
    const dbName = `vk-test-idb-invariant-${Date.now()}`;

    const api = new VaultKeyApiClient({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
    });
    const platform = createWebPlatformAdapter(api, { dbName });
    const controller = new VaultController(api, platform);
    await controller.initialize();

    // Keep offline so items & pendingMutations are persisted locally in IndexedDB
    Object.defineProperty(globalThis.navigator, "onLine", { value: false, configurable: true });

    const vaultKey = generateVaultKey();
    const vaultKeyB64 = toBase64Url(vaultKey);

    await controller.handleAuthenticated(makeAccountMeta(vaultId), vaultKey);
    await controller.createFolder("SecretFinanceFolder");
    await controller.createTag("TopSecretTag");

    const nowIso = new Date().toISOString();
    const secretItem: LoginItem = {
      id: "66666666-6666-4666-8666-666666666666",
      vaultId,
      folderId: null,
      tagIds: [],
      name: "BankOfExampleTitle",
      favorite: true,
      note: "ConfidentialNote4242",
      customFields: [
        {
          id: "cf-1",
          label: "PINCodeLabel",
          value: "998877SecretPin",
          type: "hidden",
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
      type: "login",
      username: "secret.user@bank.example",
      password: "UltraSecretPassword!2026",
      urls: ["https://secret-bank.example.com/login"],
    };

    await controller.saveItem(secretItem, true);

    // Inspect raw IndexedDB contents directly
    const rawDb = await openVaultKeyDb(dbName);
    const [rawAccount, rawEntities, rawPending, rawMetadata] = await Promise.all([
      readAllFromStore(rawDb, "accountMeta"),
      readAllFromStore(rawDb, "entities"),
      readAllFromStore(rawDb, "pendingMutations"),
      readAllFromStore(rawDb, "metadata"),
    ]);

    expect(rawEntities.length).toBe(3); // 1 folder + 1 tag + 1 item
    expect(rawPending.length).toBe(3);

    const serializedDb = JSON.stringify({
      rawAccount,
      rawEntities,
      rawPending,
      rawMetadata,
    });

    const forbiddenPlaintextSecrets = [
      "BankOfExampleTitle",
      "ConfidentialNote4242",
      "PINCodeLabel",
      "998877SecretPin",
      "secret.user@bank.example",
      "UltraSecretPassword!2026",
      "https://secret-bank.example.com/login",
      "SecretFinanceFolder",
      "TopSecretTag",
      vaultKeyB64,
    ];

    for (const secret of forbiddenPlaintextSecrets) {
      expect(serializedDb).not.toContain(secret);
    }

    // Verify stored entities actually decrypt back to original data with vaultKey
    const storedItem = (rawEntities as Array<Record<string, unknown>>).find(
      (e) => e["entityKind"] === "item",
    );
    expect(storedItem).toBeDefined();
    const decryptedItem = await decryptJsonWireRecord<LoginItem>(
      {
        encryptedBlob: storedItem!["encryptedBlob"] as string,
        nonce: storedItem!["nonce"] as string,
      },
      vaultKey,
      aadItem(vaultId, secretItem.id, "login"),
    );
    expect(decryptedItem.name).toBe("BankOfExampleTitle");
    expect(decryptedItem.password).toBe("UltraSecretPassword!2026");

    const storedFolder = (rawEntities as Array<Record<string, unknown>>).find(
      (e) => e["entityKind"] === "folder",
    );
    const decryptedFolder = await decryptJsonWireRecord<{ name: string }>(
      {
        encryptedBlob: storedFolder!["encryptedBlob"] as string,
        nonce: storedFolder!["nonce"] as string,
      },
      vaultKey,
      aadFolder(vaultId, storedFolder!["id"] as string),
    );
    expect(decryptedFolder.name).toBe("SecretFinanceFolder");

    const storedTag = (rawEntities as Array<Record<string, unknown>>).find(
      (e) => e["entityKind"] === "tag",
    );
    const decryptedTag = await decryptJsonWireRecord<{ name: string }>(
      {
        encryptedBlob: storedTag!["encryptedBlob"] as string,
        nonce: storedTag!["nonce"] as string,
      },
      vaultKey,
      aadTag(vaultId, storedTag!["id"] as string),
    );
    expect(decryptedTag.name).toBe("TopSecretTag");

    controller.dispose();
  });

  it("queues offline updates and preserves conflicting edits as (Conflict Copy) on 409 push", async () => {
    const vaultId = "77777777-7777-4777-8777-777777777777";
    const itemId = "88888888-8888-4888-8888-888888888888";
    const dbName = `vk-test-conflict-${Date.now()}`;
    const vaultKey = generateVaultKey();
    const nowIso = new Date().toISOString();

    const serverItemV2: LoginItem = {
      id: itemId,
      vaultId,
      folderId: null,
      tagIds: [],
      name: "Shared Login",
      favorite: false,
      note: "server edit",
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      type: "login",
      username: "server-user",
      password: "ServerPassword!2",
      urls: ["https://app.example.com"],
    };

    const serverWireV2 = await encryptJsonWireRecord(
      serverItemV2,
      vaultKey,
      aadItem(vaultId, itemId, "login"),
    );

    const serverSyncEntityV2: SyncEntityItem = {
      id: itemId,
      vaultId,
      folderId: null,
      type: "login",
      encryptedBlob: serverWireV2.encryptedBlob,
      nonce: serverWireV2.nonce,
      revision: 2,
      syncSeq: 10,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const createdPayloads: Array<{ id: string; encryptedBlob: string; nonce: string }> = [];

    const mockApi = {
      getAccessToken: () => "token",
      setAccessToken: () => {},
      tryRefresh: async () => "token",
      updateItem: vi.fn(async () => {
        throw new ApiError({
          status: 409,
          code: "REVISION_CONFLICT",
          message: "Item revision conflict",
          serverEntity: serverSyncEntityV2,
        });
      }),
      createItem: vi.fn(
        async (_vId: string, body: { id: string; encryptedBlob: string; nonce: string }) => {
          createdPayloads.push(body);
          return {
            item: {
              id: body.id,
              vaultId,
              folderId: null,
              type: "login" as const,
              encryptedBlob: body.encryptedBlob,
              nonce: body.nonce,
              revision: 1,
              syncSeq: 11,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            },
          };
        },
      ),
      sync: vi.fn(async (): Promise<SyncResponse> => ({
        serverTime: nowIso,
        nextCursor: 11,
        hasMore: false,
        vault: {
          id: vaultId,
          type: "personal",
          encryptedName: "v1:AAAA",
          nonce: "xchacha20poly1305:AAAA",
          role: "owner",
          wrappedVaultKey: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        keys: makeAccountMeta(vaultId).keys,
        items: [],
        folders: [],
        tags: [],
        purgedIds: { items: [], folders: [], tags: [] },
      })),
    } as unknown as VaultKeyApiClient;

    const platform = createWebPlatformAdapter(mockApi, { dbName });
    // Seed initial revision 1 item in IndexedDB
    const localItemV1: LoginItem = {
      ...serverItemV2,
      username: "initial-user",
      password: "InitialPassword!1",
    };
    const wireV1 = await encryptJsonWireRecord(
      localItemV1,
      vaultKey,
      aadItem(vaultId, itemId, "login"),
    );
    await platform.storage.saveEntity({
      id: itemId,
      vaultId,
      entityKind: "item",
      itemType: "login",
      folderId: null,
      encryptedBlob: wireV1.encryptedBlob,
      nonce: wireV1.nonce,
      revision: 1,
      syncSeq: 5,
      deletedAt: null,
    });

    const controller = new VaultController(mockApi, platform);
    await controller.initialize();

    Object.defineProperty(globalThis.navigator, "onLine", { value: false, configurable: true });
    window.dispatchEvent(new Event("offline"));
    await controller.handleAuthenticated(makeAccountMeta(vaultId), vaultKey);

    // Perform offline edit on revision 1
    const offlineEdited: LoginItem = {
      ...localItemV1,
      username: "offline-client-user",
      password: "OfflineEditedPassword!9",
    };
    await controller.saveItem(offlineEdited, false);
    expect(controller.getSnapshot().pendingMutationsCount).toBe(1);

    // Go online and sync -> 409 conflict creates a conflict copy and pushes it
    Object.defineProperty(globalThis.navigator, "onLine", { value: true, configurable: true });
    await controller.syncNow();

    const snap = controller.getSnapshot();
    expect(snap.pendingMutationsCount).toBe(0);
    expect(snap.items).toHaveLength(2);

    const serverCopy = snap.items.find((e) => e.item.id === itemId);
    const conflictCopy = snap.items.find((e) => e.item.id !== itemId);

    expect(serverCopy?.item.type).toBe("login");
    if (serverCopy?.item.type === "login") {
      expect(serverCopy.item.username).toBe("server-user");
    }

    expect(conflictCopy).toBeDefined();
    expect(conflictCopy?.item.name).toBe("Shared Login (Conflict Copy)");
    expect(conflictCopy?.item.conflictOf).toBe(itemId);
    if (conflictCopy?.item.type === "login") {
      expect(conflictCopy.item.username).toBe("offline-client-user");
    }
    expect(createdPayloads).toHaveLength(1);

    controller.dispose();
  });

  it("aborts in-flight syncNow() cleanly on lock() without repopulating items or corrupting IndexedDB", async () => {
    const vaultId = "99999999-9999-4999-8999-999999999999";
    const existingItemId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const serverNewItemId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const dbName = `vk-test-lock-race-${Date.now()}`;
    const vaultKey = generateVaultKey();
    const vaultKeyCopy = new Uint8Array(vaultKey);
    const nowIso = new Date().toISOString();

    const existingItem: LoginItem = {
      id: existingItemId,
      vaultId,
      folderId: null,
      tagIds: [],
      name: "Existing Item",
      favorite: false,
      note: "",
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      type: "login",
      username: "alice",
      password: "ExistingPassword!1",
      urls: ["https://existing.example.com"],
    };

    const serverNewItem: LoginItem = {
      ...existingItem,
      id: serverNewItemId,
      name: "Server Pulled Item",
      password: "ServerPulledPassword!2",
    };

    const existingWire = await encryptJsonWireRecord(
      existingItem,
      vaultKey,
      aadItem(vaultId, existingItemId, "login"),
    );
    const serverNewWire = await encryptJsonWireRecord(
      serverNewItem,
      vaultKey,
      aadItem(vaultId, serverNewItemId, "login"),
    );

    let syncStartedResolve!: () => void;
    const syncStarted = new Promise<void>((r) => {
      syncStartedResolve = r;
    });
    let releaseSyncResolve!: () => void;
    const releaseSync = new Promise<void>((r) => {
      releaseSyncResolve = r;
    });

    const mockApi = {
      getAccessToken: () => "token",
      setAccessToken: () => {},
      tryRefresh: async () => "token",
      sync: vi.fn(async (): Promise<SyncResponse> => {
        syncStartedResolve();
        await releaseSync;
        return {
          serverTime: nowIso,
          nextCursor: 2,
          hasMore: false,
          vault: {
            id: vaultId,
            type: "personal",
            encryptedName: "v1:AAAA",
            nonce: "xchacha20poly1305:AAAA",
            role: "owner",
            wrappedVaultKey: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          keys: makeAccountMeta(vaultId).keys,
          items: [
            {
              id: serverNewItemId,
              vaultId,
              folderId: null,
              type: "login",
              encryptedBlob: serverNewWire.encryptedBlob,
              nonce: serverNewWire.nonce,
              revision: 1,
              syncSeq: 2,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            },
          ],
          folders: [],
          tags: [],
          purgedIds: { items: [], folders: [], tags: [] },
        };
      }),
    } as unknown as VaultKeyApiClient;

    const platform = createWebPlatformAdapter(mockApi, { dbName });
    await platform.storage.saveEntity({
      id: existingItemId,
      vaultId,
      entityKind: "item",
      itemType: "login",
      folderId: null,
      encryptedBlob: existingWire.encryptedBlob,
      nonce: existingWire.nonce,
      revision: 1,
      syncSeq: 1,
      deletedAt: null,
    });

    const controller = new VaultController(mockApi, platform);
    await controller.initialize();

    // Unlock triggers background syncNow(); wait until mockApi.sync is in flight
    await controller.handleAuthenticated(makeAccountMeta(vaultId), vaultKey);
    await syncStarted;

    // Lock while sync is in flight
    await controller.lock();
    expect(controller.getSnapshot().authState).toBe("locked");
    expect(controller.hasVaultKeyInMemory()).toBe(false);
    expect(controller.getSnapshot().items).toHaveLength(0);

    // Release server response -> in-flight sync must abort cleanly
    releaseSyncResolve();
    await new Promise((r) => setTimeout(r, 30));

    expect(controller.getSnapshot().authState).toBe("locked");
    expect(controller.getSnapshot().items).toHaveLength(0);
    expect(controller.hasVaultKeyInMemory()).toBe(false);

    // Verify IndexedDB still contains only the original intact item (no zero-key corruption, no post-lock write)
    const rawDb = await openVaultKeyDb(dbName);
    const rawEntities = (await readAllFromStore(rawDb, "entities")) as Array<
      Record<string, unknown>
    >;
    expect(rawEntities).toHaveLength(1);
    expect(rawEntities[0]?.["id"]).toBe(existingItemId);

    const decryptedCheck = await decryptJsonWireRecord<LoginItem>(
      {
        encryptedBlob: rawEntities[0]!["encryptedBlob"] as string,
        nonce: rawEntities[0]!["nonce"] as string,
      },
      vaultKeyCopy,
      aadItem(vaultId, existingItemId, "login"),
    );
    expect(decryptedCheck.password).toBe("ExistingPassword!1");

    controller.dispose();
  });

  it("preserves concurrent saveItem() mutation in IndexedDB during in-flight syncNow()", async () => {
    const vaultId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const serverItemId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const concurrentItemId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const dbName = `vk-test-concurrent-save-${Date.now()}`;
    const vaultKey = generateVaultKey();
    const nowIso = new Date().toISOString();

    const serverItem: LoginItem = {
      id: serverItemId,
      vaultId,
      folderId: null,
      tagIds: [],
      name: "Server Item",
      favorite: false,
      note: "",
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      type: "login",
      username: "server",
      password: "ServerPassword!1",
      urls: ["https://server.example.com"],
    };

    const serverWire = await encryptJsonWireRecord(
      serverItem,
      vaultKey,
      aadItem(vaultId, serverItemId, "login"),
    );

    let firstSyncStartedResolve!: () => void;
    const firstSyncStarted = new Promise<void>((r) => {
      firstSyncStartedResolve = r;
    });
    let releaseFirstSyncResolve!: () => void;
    const releaseFirstSync = new Promise<void>((r) => {
      releaseFirstSyncResolve = r;
    });

    let syncCalls = 0;
    let pendingSeenBeforeCreateInFollowUp = -1;
    const createdPayloads: Array<{ id: string }> = [];

    const mockApi = {
      getAccessToken: () => "token",
      setAccessToken: () => {},
      tryRefresh: async () => "token",
      createItem: vi.fn(
        async (_vId: string, body: { id: string; encryptedBlob: string; nonce: string }) => {
          const pendingNow = await platform.storage.loadPendingMutations(vaultId);
          pendingSeenBeforeCreateInFollowUp = pendingNow.length;
          createdPayloads.push({ id: body.id });
          return {
            item: {
              id: body.id,
              vaultId,
              folderId: null,
              type: "login" as const,
              encryptedBlob: body.encryptedBlob,
              nonce: body.nonce,
              revision: 1,
              syncSeq: 2,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            },
          };
        },
      ),
      sync: vi.fn(async (): Promise<SyncResponse> => {
        syncCalls += 1;
        if (syncCalls === 1) {
          firstSyncStartedResolve();
          await releaseFirstSync;
          return {
            serverTime: nowIso,
            nextCursor: 1,
            hasMore: false,
            vault: {
              id: vaultId,
              type: "personal",
              encryptedName: "v1:AAAA",
              nonce: "xchacha20poly1305:AAAA",
              role: "owner",
              wrappedVaultKey: null,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            keys: makeAccountMeta(vaultId).keys,
            items: [
              {
                id: serverItemId,
                vaultId,
                folderId: null,
                type: "login",
                encryptedBlob: serverWire.encryptedBlob,
                nonce: serverWire.nonce,
                revision: 1,
                syncSeq: 1,
                createdAt: nowIso,
                updatedAt: nowIso,
                deletedAt: null,
              },
            ],
            folders: [],
            tags: [],
            purgedIds: { items: [], folders: [], tags: [] },
          };
        }
        return {
          serverTime: nowIso,
          nextCursor: 2,
          hasMore: false,
          vault: {
            id: vaultId,
            type: "personal",
            encryptedName: "v1:AAAA",
            nonce: "xchacha20poly1305:AAAA",
            role: "owner",
            wrappedVaultKey: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          keys: makeAccountMeta(vaultId).keys,
          items: [],
          folders: [],
          tags: [],
          purgedIds: { items: [], folders: [], tags: [] },
        };
      }),
    } as unknown as VaultKeyApiClient;

    const platform = createWebPlatformAdapter(mockApi, { dbName });
    const controller = new VaultController(mockApi, platform);
    await controller.initialize();

    await controller.handleAuthenticated(makeAccountMeta(vaultId), vaultKey);
    await firstSyncStarted;

    const concurrentItem: LoginItem = {
      ...serverItem,
      id: concurrentItemId,
      name: "Concurrent Offline/In-Flight Item",
      password: "ConcurrentPassword!9",
    };

    // Save item while sync #1 is paused in flight -> writes encrypted entity + pendingMutation
    const savePromise = controller.saveItem(concurrentItem, true);
    await vi.waitFor(async () => {
      const pending = await platform.storage.loadPendingMutations(vaultId);
      expect(pending).toHaveLength(1);
    });

    // Release sync #1 -> persistVaultState must preserve concurrentItem's pendingMutation,
    // and queued follow-up sync must push it via createItem
    releaseFirstSyncResolve();
    await savePromise;

    expect(pendingSeenBeforeCreateInFollowUp).toBe(1);
    expect(createdPayloads).toEqual([{ id: concurrentItemId }]);
    expect(controller.getSnapshot().items).toHaveLength(2);
    expect(controller.getSnapshot().items.some((e) => e.item.id === serverItemId)).toBe(true);
    expect(controller.getSnapshot().items.some((e) => e.item.id === concurrentItemId)).toBe(true);
    expect(controller.getSnapshot().pendingMutationsCount).toBe(0);

    const rawDb = await openVaultKeyDb(dbName);
    const rawEntities = (await readAllFromStore(rawDb, "entities")) as Array<
      Record<string, unknown>
    >;
    expect(rawEntities).toHaveLength(2);

    controller.dispose();
  });
});
