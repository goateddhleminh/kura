import { describe, expect, it } from "vitest";
import {
  createEmptyVaultState,
  reconcileSyncPull,
  resolveItemPushConflict,
  type LocalItemRecord,
  type LoginItem,
} from "../src/index.js";

const VAULT_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "22222222-2222-4222-8222-222222222222";
const T0 = "2026-12-07T10:00:00.000Z";
const T1 = "2026-12-07T10:05:00.000Z";
const T2 = "2026-12-07T10:10:00.000Z";

function makeLogin(overrides: Partial<LoginItem> = {}): LoginItem {
  return {
    id: ITEM_ID,
    vaultId: VAULT_ID,
    folderId: null,
    tagIds: [],
    type: "login",
    name: "Cloud Console",
    username: "ops@example.com",
    password: "InitialPassword!1",
    urls: ["https://cloud.example.com"],
    favorite: false,
    note: "",
    customFields: [],
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  };
}

describe("Sync Engine — revision LWW, conflict preservation, and tombstone purging", () => {
  it("preserves conflicting local edit as a Conflict Copy during pull instead of silently overwriting", () => {
    const initialState = createEmptyVaultState();
    const localItem = makeLogin({ password: "ClientB-Edited-Password", updatedAt: T1 });
    initialState.lastSyncCursor = 10;
    initialState.items[ITEM_ID] = {
      item: localItem,
      revision: 1,
      syncSeq: 10,
      deletedAt: null,
    };
    initialState.pendingMutations.push({
      mutationId: "mut-1",
      entityKind: "item",
      entityId: ITEM_ID,
      op: "update",
      baseRevision: 1,
      localItem,
      queuedAt: T1,
    });

    const serverItem = makeLogin({ password: "ClientA-Server-Password", updatedAt: T2 });
    const serverRecord: LocalItemRecord = {
      item: serverItem,
      revision: 2,
      syncSeq: 15,
      deletedAt: null,
    };

    const conflictUuid = "33333333-3333-4333-8333-333333333333";
    const result = reconcileSyncPull(
      initialState,
      {
        nextCursor: 15,
        items: [serverRecord],
        folders: [],
        tags: [],
        purgedIds: { items: [], folders: [], tags: [] },
      },
      {
        nowIso: T2,
        generateId: () => conflictUuid,
      },
    );

    expect(result.state.lastSyncCursor).toBe(15);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toEqual({
      entityKind: "item",
      originalId: ITEM_ID,
      conflictCopyId: conflictUuid,
      reason: "pull_revision_mismatch",
      detectedAt: T2,
    });

    // Server version wins under original ID
    const authoritative = result.state.items[ITEM_ID];
    expect(authoritative?.revision).toBe(2);
    expect((authoritative?.item as LoginItem).password).toBe("ClientA-Server-Password");

    // Local version is preserved under new UUID with Conflict Copy metadata
    const copy = result.state.items[conflictUuid];
    expect(copy).toBeDefined();
    expect(copy?.item.name).toBe("Cloud Console (Conflict Copy)");
    expect(copy?.item.conflictOf).toBe(ITEM_ID);
    expect(copy?.item.conflictDetectedAt).toBe(T2);
    expect((copy?.item as LoginItem).password).toBe("ClientB-Edited-Password");

    // Queued as a new create mutation for next push
    expect(result.state.pendingMutations).toHaveLength(1);
    expect(result.state.pendingMutations[0]?.op).toBe("create");
    expect(result.state.pendingMutations[0]?.entityId).toBe(conflictUuid);
  });

  it("handles 409 REVISION_CONFLICT on push by preserving conflict copy", () => {
    const state = createEmptyVaultState();
    const localItem = makeLogin({ password: "LocalPushEdit!2" });
    state.items[ITEM_ID] = { item: localItem, revision: 1, syncSeq: 5, deletedAt: null };
    state.pendingMutations.push({
      mutationId: "mut-push-1",
      entityKind: "item",
      entityId: ITEM_ID,
      op: "update",
      baseRevision: 1,
      localItem,
      queuedAt: T1,
    });

    const serverRec: LocalItemRecord = {
      item: makeLogin({ password: "ServerNewer!3", updatedAt: T2 }),
      revision: 2,
      syncSeq: 9,
      deletedAt: null,
    };

    const copyId = "44444444-4444-4444-8444-444444444444";
    const resolved = resolveItemPushConflict(state, localItem, serverRec, {
      newId: copyId,
      nowIso: T2,
    });

    expect(resolved.conflicts).toHaveLength(1);
    expect(resolved.conflicts[0]?.reason).toBe("push_409_conflict");
    expect((resolved.state.items[ITEM_ID]?.item as LoginItem).password).toBe("ServerNewer!3");
    expect(resolved.state.items[copyId]?.item.name).toBe("Cloud Console (Conflict Copy)");
    expect(resolved.state.items[copyId]?.item.conflictOf).toBe(ITEM_ID);
    expect(resolved.state.pendingMutations).toHaveLength(1);
    expect(resolved.state.pendingMutations[0]?.entityId).toBe(copyId);
  });

  it("cleans up purged tombstones from local offline store", () => {
    const state = createEmptyVaultState();
    const folderId = "55555555-5555-4555-8555-555555555555";
    const tagId = "66666666-6666-4666-8666-666666666666";

    state.items[ITEM_ID] = { item: makeLogin(), revision: 2, syncSeq: 3, deletedAt: T1 };
    state.folders[folderId] = {
      folder: {
        id: folderId,
        vaultId: VAULT_ID,
        parentId: null,
        name: "Old Folder",
        createdAt: T0,
        updatedAt: T1,
      },
      revision: 1,
      syncSeq: 2,
      deletedAt: T1,
    };
    state.tags[tagId] = {
      tag: {
        id: tagId,
        vaultId: VAULT_ID,
        name: "Old Tag",
        createdAt: T0,
        updatedAt: T1,
      },
      revision: 1,
      syncSeq: 2,
      deletedAt: T1,
    };

    const next = reconcileSyncPull(state, {
      nextCursor: 20,
      items: [],
      folders: [],
      tags: [],
      purgedIds: {
        items: [ITEM_ID],
        folders: [folderId],
        tags: [tagId],
      },
    });

    expect(next.state.items[ITEM_ID]).toBeUndefined();
    expect(next.state.folders[folderId]).toBeUndefined();
    expect(next.state.tags[tagId]).toBeUndefined();
    expect(next.state.lastSyncCursor).toBe(20);
  });
});
