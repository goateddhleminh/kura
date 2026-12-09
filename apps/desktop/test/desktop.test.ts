import {
  aadItem,
  encryptJsonWireRecord,
  generateVaultKey,
  zeroize,
  type AuthSuccessResponse,
  type LoginItem,
  type SyncEntityItem,
} from "@vaultkey/core";
import type {
  CachedUserAccountMeta,
  EncryptedCachedEntity,
  EncryptedPendingMutation,
} from "@vaultkey/ui";
import { describe, expect, it } from "vitest";
import { createDesktopPlatformAdapter } from "../src/adapters/DesktopPlatformAdapter.js";
import { DesktopApiClient } from "../src/api/desktopClient.js";
import { DesktopVaultController } from "../src/state/desktopVaultStore.js";
import type { TauriBridge } from "../src/tauri/bridge.js";

function createMockTauriEnv() {
  let accountMeta: CachedUserAccountMeta | null = null;
  const entities = new Map<string, EncryptedCachedEntity>();
  const pending = new Map<string, EncryptedPendingMutation>();
  const settings = new Map<string, string>();
  let refreshToken: string | null = null;
  let helloEnabled = false;
  let masterUnlockedInProcess = false;
  let wrappedQuickKey: number[] | null = null;
  let captureProtected = false;
  let clipboardText = "";
  let clipboardDigest: string | null = null;
  const eventListeners = new Map<string, Array<(e: { payload: unknown }) => void>>();

  const bridge: TauriBridge = {
    async invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
      switch (cmd) {
        case "db_save_account_meta":
          accountMeta = args["meta"] as CachedUserAccountMeta;
          return undefined as T;
        case "db_load_account_meta":
          return accountMeta as T;
        case "db_save_entities": {
          const list = args["entities"] as EncryptedCachedEntity[];
          for (const e of list) {
            entities.set(`${e.vaultId}:${e.entityKind}:${e.id}`, e);
          }
          return undefined as T;
        }
        case "db_load_entities": {
          const vaultId = args["vaultId"] as string;
          return Array.from(entities.values()).filter((e) => e.vaultId === vaultId) as T;
        }
        case "db_delete_entity": {
          entities.delete(
            `${String(args["vaultId"])}:${String(args["entityKind"])}:${String(args["id"])}`,
          );
          return undefined as T;
        }
        case "db_save_pending_mutation": {
          const mut = args["mutation"] as EncryptedPendingMutation;
          pending.set(mut.mutationId, mut);
          return undefined as T;
        }
        case "db_load_pending_mutations": {
          const vaultId = args["vaultId"] as string;
          return Array.from(pending.values()).filter((m) => m.vaultId === vaultId) as T;
        }
        case "db_remove_pending_mutation":
          pending.delete(String(args["mutationId"]));
          return undefined as T;
        case "db_replace_pending_mutations": {
          const vaultId = args["vaultId"] as string;
          for (const [k, v] of pending.entries()) {
            if (v.vaultId === vaultId) pending.delete(k);
          }
          for (const m of args["mutations"] as EncryptedPendingMutation[]) {
            pending.set(m.mutationId, m);
          }
          return undefined as T;
        }
        case "db_save_setting":
          settings.set(String(args["key"]), String(args["valueJson"]));
          return undefined as T;
        case "db_load_setting":
          return (settings.get(String(args["key"])) ?? null) as T;
        case "db_clear_vault_data":
          entities.clear();
          pending.clear();
          return undefined as T;
        case "db_clear_all":
          accountMeta = null;
          entities.clear();
          pending.clear();
          settings.clear();
          refreshToken = null;
          helloEnabled = false;
          wrappedQuickKey = null;
          return undefined as T;
        case "secret_save_refresh_token":
          refreshToken = String(args["token"]);
          return undefined as T;
        case "secret_load_refresh_token":
          return refreshToken as T;
        case "secret_clear_refresh_token":
          refreshToken = null;
          return undefined as T;
        case "hello_is_available":
          return true as T;
        case "hello_is_enabled":
          return helloEnabled as T;
        case "hello_requires_master_password":
          return (!helloEnabled || !masterUnlockedInProcess) as T;
        case "hello_mark_master_unlocked":
          masterUnlockedInProcess = true;
          return undefined as T;
        case "hello_enable_quick_unlock":
          helloEnabled = true;
          masterUnlockedInProcess = true;
          wrappedQuickKey = [...(args["vaultKey"] as number[])];
          return undefined as T;
        case "hello_disable_quick_unlock":
          helloEnabled = false;
          wrappedQuickKey = null;
          return undefined as T;
        case "hello_quick_unlock":
          if (!helloEnabled || !masterUnlockedInProcess || !wrappedQuickKey) {
            throw new Error("Master password required");
          }
          return [...wrappedQuickKey] as T;
        case "window_set_screen_capture_protection":
          captureProtected = Boolean(args["enabled"]);
          return undefined as T;
        case "window_get_screen_capture_protection":
          return captureProtected as T;
        case "clipboard_copy_secret": {
          clipboardText = String(args["text"]);
          clipboardDigest = `sha256:${clipboardText}`;
          return clipboardDigest as T;
        }
        case "clipboard_clear_if_unchanged": {
          if (clipboardDigest && args["expectedDigest"] === clipboardDigest) {
            clipboardText = "";
            clipboardDigest = null;
            return true as T;
          }
          return false as T;
        }
        case "favicon_load_all":
          return {} as T;
        case "favicon_fetch_permanent":
          return null as T;
        default:
          throw new Error(`Unhandled mock Tauri command: ${cmd}`);
      }
    },
    async listen<T>(event: string, handler: (e: { payload: T }) => void) {
      const list = eventListeners.get(event) ?? [];
      const wrapped = handler as (e: { payload: unknown }) => void;
      list.push(wrapped);
      eventListeners.set(event, list);
      return () => {
        const cur = eventListeners.get(event) ?? [];
        eventListeners.set(
          event,
          cur.filter((fn) => fn !== wrapped),
        );
      };
    },
  };

  return {
    bridge,
    getRefreshToken: () => refreshToken,
    getCaptureProtected: () => captureProtected,
    getClipboardText: () => clipboardText,
    setClipboardExternally: (text: string) => {
      clipboardText = text;
      clipboardDigest = `sha256:${text}`;
    },
    getEntities: () => Array.from(entities.values()),
    simulateAppRestart: () => {
      masterUnlockedInProcess = false;
    },
    emitSystemLock: () => {
      for (const fn of eventListeners.get("vault://system-lock") ?? []) {
        fn({ payload: "session_lock" });
      }
    },
  };
}

describe("Desktop client, DPAPI secrets, Windows Hello policy, offline sync & system-lock", () => {
  it("sends X-VaultKey-Client: desktop and persists/rotates refresh token via DPAPI secret commands", async () => {
    const env = createMockTauriEnv();
    const requests: Array<{ url: string; headers: Headers; body: string | null }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: String(input),
        headers,
        body: typeof init?.body === "string" ? init.body : null,
      });

      if (String(input).endsWith("/api/v1/auth/login")) {
        return new Response(
          JSON.stringify({
            status: "authenticated",
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              email: "alice@example.com",
              locale: "en",
            },
            personalVaultId: "22222222-2222-4222-8222-222222222222",
            keys: {
              kdfAlgorithm: "argon2id",
              kdfMemoryKiB: 65536,
              kdfIterations: 3,
              kdfParallelism: 1,
              salt: "c2FsdA",
              wrappedVaultKey: "{}",
              wrappedVaultKeyByRecovery: null,
              publicKey: "pk",
              wrappedPrivateKey: "{}",
              keyVersion: 1,
            },
            session: {
              id: "33333333-3333-4333-8333-333333333333",
              deviceName: "Desktop",
              deviceType: "desktop",
              platform: "windows",
              lastActiveAt: "2026-12-07T00:00:00Z",
              createdAt: "2026-12-07T00:00:00Z",
            },
            accessToken: "access-1",
            refreshToken: "refresh-1",
          }),
          { status: 200 },
        );
      }

      if (String(input).endsWith("/api/v1/auth/refresh")) {
        return new Response(
          JSON.stringify({
            accessToken: "access-2",
            refreshToken: "refresh-2",
            sessionId: "33333333-3333-4333-8333-333333333333",
          }),
          { status: 200 },
        );
      }

      return new Response("{}", { status: 200 });
    };

    const api = new DesktopApiClient({
      baseUrl: "http://localhost:3001",
      bridge: env.bridge,
      fetchImpl: mockFetch,
    });

    await api.login({
      email: "alice@example.com",
      authKey: "auth-key",
      device: { deviceName: "Desktop", deviceType: "desktop", platform: "windows" },
    });
    expect(requests[0]?.headers.get("X-VaultKey-Client")).toBe("desktop");
    expect(env.getRefreshToken()).toBe("refresh-1");

    const refreshed = await api.tryRefresh();
    expect(refreshed).toBe("access-2");
    expect(requests[1]?.headers.get("X-VaultKey-Client")).toBe("desktop");
    expect(JSON.parse(requests[1]?.body ?? "{}")).toEqual({ refreshToken: "refresh-1" });
    expect(env.getRefreshToken()).toBe("refresh-2");

    await api.logout();
    expect(env.getRefreshToken()).toBeNull();
  });

  it("enforces Windows Hello cold-restart policy, screen-capture toggle, system-lock zeroize, and conflict preservation", async () => {
    const env = createMockTauriEnv();
    const vaultKey = generateVaultKey();
    const vaultId = "22222222-2222-4222-8222-222222222222";
    const itemId = "44444444-4444-4444-8444-444444444444";

    const serverItemPayload: LoginItem = {
      id: itemId,
      vaultId,
      folderId: null,
      tagIds: [],
      type: "login",
      name: "Cloud Console",
      favorite: false,
      note: "Server note",
      customFields: [],
      username: "admin",
      password: "ServerPassword#2",
      urls: ["https://console.example.com"],
      createdAt: "2026-12-07T00:00:00Z",
      updatedAt: "2026-12-07T00:05:00Z",
    };

    const serverWire = await encryptJsonWireRecord(
      serverItemPayload,
      vaultKey,
      aadItem(vaultId, itemId, "login"),
    );

    const serverSyncItem: SyncEntityItem = {
      id: itemId,
      vaultId,
      folderId: null,
      type: "login",
      encryptedBlob: serverWire.encryptedBlob,
      nonce: serverWire.nonce,
      revision: 2,
      syncSeq: 10,
      createdAt: "2026-12-07T00:00:00Z",
      updatedAt: "2026-12-07T00:05:00Z",
      deletedAt: null,
    };

    let onlineMode = true;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/sync")) {
        return new Response(
          JSON.stringify({
            serverTime: "2026-12-07T00:05:00Z",
            nextCursor: 10,
            hasMore: false,
            vault: {
              id: vaultId,
              type: "personal",
              encryptedName: "v1:abc",
              nonce: "xchacha20poly1305:def",
              role: "owner",
              wrappedVaultKey: null,
              createdAt: "2026-12-07T00:00:00Z",
              updatedAt: "2026-12-07T00:00:00Z",
            },
            keys: {
              kdfAlgorithm: "argon2id",
              kdfMemoryKiB: 65536,
              kdfIterations: 3,
              kdfParallelism: 1,
              salt: "c2FsdA",
              wrappedVaultKey: "{}",
              wrappedVaultKeyByRecovery: null,
              publicKey: "pk",
              wrappedPrivateKey: "{}",
              keyVersion: 1,
            },
            items: [serverSyncItem],
            folders: [],
            tags: [],
            purgedIds: { items: [], folders: [], tags: [] },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith(`/items/${itemId}`) && init?.method === "PUT") {
        // Trigger 409 revision conflict
        return new Response(
          JSON.stringify({
            error: { code: "REVISION_CONFLICT", message: "Conflict" },
            serverEntity: serverSyncItem,
          }),
          { status: 409 },
        );
      }

      if (url.endsWith("/items") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          id: string;
          type: "login";
          encryptedBlob: string;
          nonce: string;
        };
        return new Response(
          JSON.stringify({
            item: {
              id: body.id,
              vaultId,
              folderId: null,
              type: body.type,
              encryptedBlob: body.encryptedBlob,
              nonce: body.nonce,
              revision: 1,
              syncSeq: 11,
              createdAt: "2026-12-07T00:06:00Z",
              updatedAt: "2026-12-07T00:06:00Z",
              deletedAt: null,
            },
          }),
          { status: 201 },
        );
      }

      return new Response("{}", { status: 200 });
    };

    const api = new DesktopApiClient({
      baseUrl: "http://localhost:3001",
      bridge: env.bridge,
      fetchImpl: mockFetch,
    });
    const platform = createDesktopPlatformAdapter(api, env.bridge);
    const controller = new DesktopVaultController(api, platform);

    const authResp: AuthSuccessResponse = {
      status: "authenticated",
      user: {
        id: "11111111-1111-4111-8111-111111111111",
        email: "alice@example.com",
        locale: "en",
      },
      personalVaultId: vaultId,
      keys: {
        kdfAlgorithm: "argon2id",
        kdfMemoryKiB: 65536,
        kdfIterations: 3,
        kdfParallelism: 1,
        salt: "c2FsdA",
        wrappedVaultKey: "{}",
        wrappedVaultKeyByRecovery: null,
        publicKey: "pk",
        wrappedPrivateKey: "{}",
        keyVersion: 1,
      },
      session: {
        id: "33333333-3333-4333-8333-333333333333",
        deviceName: "Desktop",
        deviceType: "desktop",
        platform: "windows",
        lastActiveAt: "2026-12-07T00:00:00Z",
        createdAt: "2026-12-07T00:00:00Z",
      },
      accessToken: "access-1",
      refreshToken: "refresh-1",
    };

    api.setAccessToken(authResp.accessToken);
    await controller.initialize();
    await controller.handleAuthenticated(authResp, new Uint8Array(vaultKey));
    await controller.syncNow();

    expect(controller.getSnapshot().items).toHaveLength(1);
    // SQLite cache stores only ciphertext
    expect(JSON.stringify(env.getEntities())).not.toContain("ServerPassword#2");

    // Enable Windows Hello & screen-capture protection
    await controller.toggleBiometrics(true);
    await controller.updateSettings({ screenCaptureProtection: true });
    expect(env.getCaptureProtected()).toBe(true);
    expect(controller.getSnapshot().biometricsEnabled).toBe(true);
    expect(controller.getSnapshot().requiresMasterPassword).toBe(false);

    // Copy secret and verify system-lock immediately locks, zeroizes, and clears clipboard
    await controller.copySecret("ServerPassword#2");
    expect(env.getClipboardText()).toBe("ServerPassword#2");

    env.emitSystemLock();
    await new Promise((r) => setTimeout(r, 20));
    expect(controller.getSnapshot().authState).toBe("locked");
    expect(controller.hasVaultKeyInMemory()).toBe(false);
    expect(env.getClipboardText()).toBe("");

    // In-session Windows Hello quick-unlock succeeds
    const bioKey = await controller.unlockWithBiometrics();
    expect(bioKey).not.toBeNull();
    await controller.unlockWithVaultKey(bioKey!);
    expect(controller.getSnapshot().authState).toBe("unlocked");

    // Simulate cold restart -> requires Master Password
    env.simulateAppRestart();
    await controller.lock();
    expect(controller.getSnapshot().requiresMasterPassword).toBe(true);
    expect(await controller.unlockWithBiometrics()).toBeNull();

    // Unlock with Master Password again -> allows offline edit & conflict preservation
    await controller.unlockWithVaultKey(new Uint8Array(vaultKey), { viaBiometrics: false });
    expect(controller.getSnapshot().requiresMasterPassword).toBe(false);

    // Simulate offline edit at stale revision 1 while server has revision 2
    onlineMode = false;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => onlineMode,
    });

    await controller.saveItem(
      {
        ...serverItemPayload,
        password: "OfflineEditedPassword#99",
        updatedAt: "2026-12-07T00:05:30Z",
      },
      false,
    );
    expect(controller.getSnapshot().pendingMutationsCount).toBe(1);

    // Come back online -> sync detects 409 and preserves conflict copy!
    onlineMode = true;
    await controller.syncNow();
    const itemsAfterConflict = controller.getSnapshot().items;
    expect(itemsAfterConflict).toHaveLength(2);
    expect(itemsAfterConflict.some((i) => i.item.name === "Cloud Console")).toBe(true);
    expect(
      itemsAfterConflict.some(
        (i) => i.item.name === "Cloud Console (Conflict Copy)" && i.item.conflictOf === itemId,
      ),
    ).toBe(true);

    controller.dispose();
    zeroize(vaultKey);
  });

  it("permanently caches loaded website logos from SQLite and serves them instantaneously across reloads", async () => {
    const savedLogo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    const fetchedLogo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAAC";
    let fetchCalls = 0;

    const faviconBridge: TauriBridge = {
      async invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
        if (cmd === "favicon_load_all") {
          return { "chess.com": savedLogo } as T;
        }
        if (cmd === "favicon_fetch_permanent") {
          fetchCalls += 1;
          if (args["domain"] === "lichess.org") {
            return fetchedLogo as T;
          }
          return null as T;
        }
        throw new Error(`Unexpected command ${cmd}`);
      },
      async listen() {
        return () => undefined;
      },
    };

    const api = new DesktopApiClient({
      baseUrl: "http://localhost:3001",
      bridge: faviconBridge,
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
    const platform = createDesktopPlatformAdapter(api, faviconBridge);

    // Pre-hydrated logo from SQLite loads with 0 remote fetch calls
    const chessUrl = await platform.favicon.fetchFaviconUrl("www.chess.com");
    expect(chessUrl).toBe(savedLogo);
    expect(platform.favicon.getCachedFaviconUrl?.("chess.com")).toBe(savedLogo);
    expect(fetchCalls).toBe(0);

    // First-time domain fetches once via Rust permanent command and stays cached permanently
    const lichessUrl = await platform.favicon.fetchFaviconUrl("lichess.org");
    expect(lichessUrl).toBe(fetchedLogo);
    expect(fetchCalls).toBe(1);

    // Subsequent calls and lock/revokeAll never lose or re-fetch permanent data: logos
    platform.favicon.revokeAll();
    expect(platform.favicon.getCachedFaviconUrl?.("lichess.org")).toBe(fetchedLogo);
    expect(await platform.favicon.fetchFaviconUrl("lichess.org")).toBe(fetchedLogo);
    expect(fetchCalls).toBe(1);
  });
});
