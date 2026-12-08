import type { Folder, Tag, VaultItem } from "../schemas/items.js";
import type { SyncPurgedIds } from "../schemas/api.js";

export type SyncEntityKind = "item" | "folder" | "tag";
export type MutationOp = "create" | "update" | "delete";

export interface PendingItemMutation {
  mutationId: string;
  entityKind: "item";
  entityId: string;
  op: MutationOp;
  baseRevision: number;
  localItem?: VaultItem;
  permanent?: boolean;
  queuedAt: string;
}

export interface PendingFolderMutation {
  mutationId: string;
  entityKind: "folder";
  entityId: string;
  op: MutationOp;
  baseRevision: number;
  localFolder?: Folder;
  permanent?: boolean;
  queuedAt: string;
}

export interface PendingTagMutation {
  mutationId: string;
  entityKind: "tag";
  entityId: string;
  op: MutationOp;
  baseRevision: number;
  localTag?: Tag;
  permanent?: boolean;
  queuedAt: string;
}

export type PendingMutation = PendingItemMutation | PendingFolderMutation | PendingTagMutation;

export interface LocalItemRecord {
  item: VaultItem;
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export interface LocalFolderRecord {
  folder: Folder;
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export interface LocalTagRecord {
  tag: Tag;
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export interface LocalVaultState {
  lastSyncCursor: number;
  items: Record<string, LocalItemRecord>;
  folders: Record<string, LocalFolderRecord>;
  tags: Record<string, LocalTagRecord>;
  pendingMutations: PendingMutation[];
}

export interface SyncConflictRecord {
  entityKind: SyncEntityKind;
  originalId: string;
  conflictCopyId?: string;
  reason: "pull_revision_mismatch" | "push_409_conflict" | "purged_while_dirty";
  detectedAt: string;
}

export interface DecryptedSyncPullInput {
  nextCursor: number;
  items: LocalItemRecord[];
  folders: LocalFolderRecord[];
  tags: LocalTagRecord[];
  purgedIds: SyncPurgedIds;
}

export interface SyncReconcileResult {
  state: LocalVaultState;
  conflicts: SyncConflictRecord[];
}

function defaultUuid(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * Clones a local VaultItem into a conflict copy preserving all fields under a new UUID.
 */
export function buildConflictCopyItem(
  localItem: VaultItem,
  options?: {
    newId?: string;
    nowIso?: string;
  },
): VaultItem {
  const newId = options?.newId ?? defaultUuid();
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const conflictSuffix = " (Conflict Copy)";
  const baseName = localItem.name.endsWith(conflictSuffix)
    ? localItem.name
    : `${localItem.name}${conflictSuffix}`;

  return {
    ...localItem,
    id: newId,
    name: baseName,
    conflictOf: localItem.id,
    conflictDetectedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Resolves a 409 REVISION_CONFLICT on item push:
 * - Server record wins under original item.id
 * - Local modified item is cloned into a new UUID conflict copy & queued as a `create` mutation
 */
export function resolveItemPushConflict(
  state: LocalVaultState,
  localItem: VaultItem,
  serverRecord: LocalItemRecord,
  options?: { newId?: string; nowIso?: string },
): SyncReconcileResult {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const conflictCopy = buildConflictCopyItem(localItem, {
    newId: options?.newId,
    nowIso,
  });

  const nextItems: Record<string, LocalItemRecord> = {
    ...state.items,
    [serverRecord.item.id]: serverRecord,
    [conflictCopy.id]: {
      item: conflictCopy,
      revision: 1,
      syncSeq: serverRecord.syncSeq,
      deletedAt: null,
    },
  };

  const filteredMutations = state.pendingMutations.filter(
    (m) => !(m.entityKind === "item" && m.entityId === localItem.id),
  );

  const conflictCreateMutation: PendingItemMutation = {
    mutationId: defaultUuid(),
    entityKind: "item",
    entityId: conflictCopy.id,
    op: "create",
    baseRevision: 0,
    localItem: conflictCopy,
    queuedAt: nowIso,
  };

  return {
    state: {
      ...state,
      items: nextItems,
      pendingMutations: [...filteredMutations, conflictCreateMutation],
    },
    conflicts: [
      {
        entityKind: "item",
        originalId: localItem.id,
        conflictCopyId: conflictCopy.id,
        reason: "push_409_conflict",
        detectedAt: nowIso,
      },
    ],
  };
}

/**
 * Resolves a 409 REVISION_CONFLICT on folder push:
 * Server record wins under original folder.id; local modified folder is cloned as a conflict copy.
 */
export function resolveFolderPushConflict(
  state: LocalVaultState,
  localFolder: Folder,
  serverRecord: LocalFolderRecord,
  options?: { newId?: string; nowIso?: string },
): SyncReconcileResult {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const newId = options?.newId ?? defaultUuid();
  const conflictCopy: Folder = {
    ...localFolder,
    id: newId,
    name: localFolder.name.endsWith(" (Conflict Copy)")
      ? localFolder.name
      : `${localFolder.name} (Conflict Copy)`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const nextFolders: Record<string, LocalFolderRecord> = {
    ...state.folders,
    [serverRecord.folder.id]: serverRecord,
    [conflictCopy.id]: {
      folder: conflictCopy,
      revision: 1,
      syncSeq: serverRecord.syncSeq,
      deletedAt: null,
    },
  };

  const filteredMutations = state.pendingMutations.filter(
    (m) => !(m.entityKind === "folder" && m.entityId === localFolder.id),
  );

  const conflictCreateMutation: PendingFolderMutation = {
    mutationId: defaultUuid(),
    entityKind: "folder",
    entityId: conflictCopy.id,
    op: "create",
    baseRevision: 0,
    localFolder: conflictCopy,
    queuedAt: nowIso,
  };

  return {
    state: {
      ...state,
      folders: nextFolders,
      pendingMutations: [...filteredMutations, conflictCreateMutation],
    },
    conflicts: [
      {
        entityKind: "folder",
        originalId: localFolder.id,
        conflictCopyId: conflictCopy.id,
        reason: "push_409_conflict",
        detectedAt: nowIso,
      },
    ],
  };
}

/**
 * Resolves a 409 REVISION_CONFLICT on tag push:
 * Server record wins under original tag.id; local modified tag is cloned as a conflict copy.
 */
export function resolveTagPushConflict(
  state: LocalVaultState,
  localTag: Tag,
  serverRecord: LocalTagRecord,
  options?: { newId?: string; nowIso?: string },
): SyncReconcileResult {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const newId = options?.newId ?? defaultUuid();
  const conflictCopy: Tag = {
    ...localTag,
    id: newId,
    name: localTag.name.endsWith(" (Conflict Copy)")
      ? localTag.name
      : `${localTag.name} (Conflict Copy)`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const nextTags: Record<string, LocalTagRecord> = {
    ...state.tags,
    [serverRecord.tag.id]: serverRecord,
    [conflictCopy.id]: {
      tag: conflictCopy,
      revision: 1,
      syncSeq: serverRecord.syncSeq,
      deletedAt: null,
    },
  };

  const filteredMutations = state.pendingMutations.filter(
    (m) => !(m.entityKind === "tag" && m.entityId === localTag.id),
  );

  const conflictCreateMutation: PendingTagMutation = {
    mutationId: defaultUuid(),
    entityKind: "tag",
    entityId: conflictCopy.id,
    op: "create",
    baseRevision: 0,
    localTag: conflictCopy,
    queuedAt: nowIso,
  };

  return {
    state: {
      ...state,
      tags: nextTags,
      pendingMutations: [...filteredMutations, conflictCreateMutation],
    },
    conflicts: [
      {
        entityKind: "tag",
        originalId: localTag.id,
        conflictCopyId: conflictCopy.id,
        reason: "push_409_conflict",
        detectedAt: nowIso,
      },
    ],
  };
}

/**
 * Reconciles an incremental GET /sync pull response (already decrypted client-side)
 * against local cached state and pending offline mutations:
 * - Applies LWW by server revision while preserving conflicting local item edits as conflict copies.
 * - Cleans up purgedIds tombstones from local offline stores.
 * - Advances lastSyncCursor monotonically.
 */
export function reconcileSyncPull(
  state: LocalVaultState,
  pull: DecryptedSyncPullInput,
  options?: { nowIso?: string; generateId?: () => string },
): SyncReconcileResult {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const generateId = options?.generateId ?? defaultUuid;
  const conflicts: SyncConflictRecord[] = [];

  const nextItems: Record<string, LocalItemRecord> = { ...state.items };
  const nextFolders: Record<string, LocalFolderRecord> = { ...state.folders };
  const nextTags: Record<string, LocalTagRecord> = { ...state.tags };
  let nextMutations = [...state.pendingMutations];

  // 1. Reconcile pulled items
  for (const serverRec of pull.items) {
    const id = serverRec.item.id;
    const matching = nextMutations.filter(
      (m): m is PendingItemMutation => m.entityKind === "item" && m.entityId === id,
    );

    if (matching.length > 0) {
      const hasCreate = matching.some((m) => m.op === "create");
      const latestUpdate = [...matching]
        .reverse()
        .find((m) => m.op === "update" && m.localItem !== undefined);
      const latestCreate = [...matching]
        .reverse()
        .find((m) => m.op === "create" && m.localItem !== undefined);
      const hasDelete = matching.some((m) => m.op === "delete");
      const serverAdvanced =
        !hasCreate &&
        matching.some(
          (m) => (m.op === "update" || m.op === "delete") && serverRec.revision > m.baseRevision,
        );

      if (serverAdvanced && latestUpdate?.localItem) {
        const conflictCopy = buildConflictCopyItem(latestUpdate.localItem, {
          newId: generateId(),
          nowIso,
        });
        nextItems[id] = serverRec;
        nextItems[conflictCopy.id] = {
          item: conflictCopy,
          revision: 1,
          syncSeq: serverRec.syncSeq,
          deletedAt: null,
        };
        nextMutations = nextMutations.filter(
          (m) => !(m.entityKind === "item" && m.entityId === id),
        );
        nextMutations.push({
          mutationId: generateId(),
          entityKind: "item",
          entityId: conflictCopy.id,
          op: "create",
          baseRevision: 0,
          localItem: conflictCopy,
          queuedAt: nowIso,
        });
        conflicts.push({
          entityKind: "item",
          originalId: id,
          conflictCopyId: conflictCopy.id,
          reason: "pull_revision_mismatch",
          detectedAt: nowIso,
        });
        continue;
      }

      if (serverAdvanced && hasDelete) {
        // Server modified entity after local delete -> server version wins; drop stale deletes
        nextItems[id] = serverRec;
        nextMutations = nextMutations.filter(
          (m) => !(m.entityKind === "item" && m.entityId === id),
        );
        conflicts.push({
          entityKind: "item",
          originalId: id,
          reason: "pull_revision_mismatch",
          detectedAt: nowIso,
        });
        continue;
      }

      // serverRec.revision <= baseRevision or pending create: preserve local pending state
      const localSnapshot = latestUpdate?.localItem ?? latestCreate?.localItem;
      if (!nextItems[id] && localSnapshot) {
        nextItems[id] = {
          item: localSnapshot,
          revision: Math.max(serverRec.revision, 1),
          syncSeq: serverRec.syncSeq,
          deletedAt: hasDelete ? nowIso : null,
        };
      }
      continue;
    }

    const existing = nextItems[id];
    if (
      !existing ||
      serverRec.revision >= existing.revision ||
      serverRec.syncSeq >= existing.syncSeq
    ) {
      nextItems[id] = serverRec;
    }
  }

  // 2. Reconcile pulled folders
  for (const serverRec of pull.folders) {
    const id = serverRec.folder.id;
    const matching = nextMutations.filter(
      (m): m is PendingFolderMutation => m.entityKind === "folder" && m.entityId === id,
    );

    if (matching.length > 0) {
      const hasCreate = matching.some((m) => m.op === "create");
      const latestUpdate = [...matching]
        .reverse()
        .find((m) => m.op === "update" && m.localFolder !== undefined);
      const latestCreate = [...matching]
        .reverse()
        .find((m) => m.op === "create" && m.localFolder !== undefined);
      const hasDelete = matching.some((m) => m.op === "delete");
      const serverAdvanced =
        !hasCreate &&
        matching.some(
          (m) => (m.op === "update" || m.op === "delete") && serverRec.revision > m.baseRevision,
        );

      if (serverAdvanced && latestUpdate?.localFolder) {
        const copyId = generateId();
        const conflictCopy: Folder = {
          ...latestUpdate.localFolder,
          id: copyId,
          name: latestUpdate.localFolder.name.endsWith(" (Conflict Copy)")
            ? latestUpdate.localFolder.name
            : `${latestUpdate.localFolder.name} (Conflict Copy)`,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        nextFolders[id] = serverRec;
        nextFolders[copyId] = {
          folder: conflictCopy,
          revision: 1,
          syncSeq: serverRec.syncSeq,
          deletedAt: null,
        };
        nextMutations = nextMutations.filter(
          (m) => !(m.entityKind === "folder" && m.entityId === id),
        );
        nextMutations.push({
          mutationId: generateId(),
          entityKind: "folder",
          entityId: copyId,
          op: "create",
          baseRevision: 0,
          localFolder: conflictCopy,
          queuedAt: nowIso,
        });
        conflicts.push({
          entityKind: "folder",
          originalId: id,
          conflictCopyId: copyId,
          reason: "pull_revision_mismatch",
          detectedAt: nowIso,
        });
        continue;
      }

      if (serverAdvanced && hasDelete) {
        nextFolders[id] = serverRec;
        nextMutations = nextMutations.filter(
          (m) => !(m.entityKind === "folder" && m.entityId === id),
        );
        conflicts.push({
          entityKind: "folder",
          originalId: id,
          reason: "pull_revision_mismatch",
          detectedAt: nowIso,
        });
        continue;
      }

      const localSnapshot = latestUpdate?.localFolder ?? latestCreate?.localFolder;
      if (!nextFolders[id] && localSnapshot) {
        nextFolders[id] = {
          folder: localSnapshot,
          revision: Math.max(serverRec.revision, 1),
          syncSeq: serverRec.syncSeq,
          deletedAt: hasDelete ? nowIso : null,
        };
      }
      continue;
    }

    const existing = nextFolders[id];
    if (
      !existing ||
      serverRec.revision >= existing.revision ||
      serverRec.syncSeq >= existing.syncSeq
    ) {
      nextFolders[id] = serverRec;
    }
  }

  // 3. Reconcile pulled tags
  for (const serverRec of pull.tags) {
    const id = serverRec.tag.id;
    const matching = nextMutations.filter(
      (m): m is PendingTagMutation => m.entityKind === "tag" && m.entityId === id,
    );

    if (matching.length > 0) {
      const hasCreate = matching.some((m) => m.op === "create");
      const latestUpdate = [...matching]
        .reverse()
        .find((m) => m.op === "update" && m.localTag !== undefined);
      const latestCreate = [...matching]
        .reverse()
        .find((m) => m.op === "create" && m.localTag !== undefined);
      const hasDelete = matching.some((m) => m.op === "delete");
      const serverAdvanced =
        !hasCreate &&
        matching.some(
          (m) => (m.op === "update" || m.op === "delete") && serverRec.revision > m.baseRevision,
        );

      if (serverAdvanced && latestUpdate?.localTag) {
        const copyId = generateId();
        const conflictCopy: Tag = {
          ...latestUpdate.localTag,
          id: copyId,
          name: latestUpdate.localTag.name.endsWith(" (Conflict Copy)")
            ? latestUpdate.localTag.name
            : `${latestUpdate.localTag.name} (Conflict Copy)`,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        nextTags[id] = serverRec;
        nextTags[copyId] = {
          tag: conflictCopy,
          revision: 1,
          syncSeq: serverRec.syncSeq,
          deletedAt: null,
        };
        nextMutations = nextMutations.filter((m) => !(m.entityKind === "tag" && m.entityId === id));
        nextMutations.push({
          mutationId: generateId(),
          entityKind: "tag",
          entityId: copyId,
          op: "create",
          baseRevision: 0,
          localTag: conflictCopy,
          queuedAt: nowIso,
        });
        conflicts.push({
          entityKind: "tag",
          originalId: id,
          conflictCopyId: copyId,
          reason: "pull_revision_mismatch",
          detectedAt: nowIso,
        });
        continue;
      }

      if (serverAdvanced && hasDelete) {
        nextTags[id] = serverRec;
        nextMutations = nextMutations.filter((m) => !(m.entityKind === "tag" && m.entityId === id));
        conflicts.push({
          entityKind: "tag",
          originalId: id,
          reason: "pull_revision_mismatch",
          detectedAt: nowIso,
        });
        continue;
      }

      const localSnapshot = latestUpdate?.localTag ?? latestCreate?.localTag;
      if (!nextTags[id] && localSnapshot) {
        nextTags[id] = {
          tag: localSnapshot,
          revision: Math.max(serverRec.revision, 1),
          syncSeq: serverRec.syncSeq,
          deletedAt: hasDelete ? nowIso : null,
        };
      }
      continue;
    }

    const existing = nextTags[id];
    if (
      !existing ||
      serverRec.revision >= existing.revision ||
      serverRec.syncSeq >= existing.syncSeq
    ) {
      nextTags[id] = serverRec;
    }
  }

  // 4. Clean up purged tombstones
  for (const purgedItemId of pull.purgedIds.items) {
    const matching = nextMutations.filter(
      (m): m is PendingItemMutation => m.entityKind === "item" && m.entityId === purgedItemId,
    );
    const latestUpdate = [...matching]
      .reverse()
      .find((m) => m.op === "update" && m.localItem !== undefined);
    nextMutations = nextMutations.filter(
      (m) => !(m.entityKind === "item" && m.entityId === purgedItemId),
    );
    if (latestUpdate?.localItem) {
      const conflictCopy = buildConflictCopyItem(latestUpdate.localItem, {
        newId: generateId(),
        nowIso,
      });
      nextItems[conflictCopy.id] = {
        item: conflictCopy,
        revision: 1,
        syncSeq: pull.nextCursor,
        deletedAt: null,
      };
      nextMutations.push({
        mutationId: generateId(),
        entityKind: "item",
        entityId: conflictCopy.id,
        op: "create",
        baseRevision: 0,
        localItem: conflictCopy,
        queuedAt: nowIso,
      });
      conflicts.push({
        entityKind: "item",
        originalId: purgedItemId,
        conflictCopyId: conflictCopy.id,
        reason: "purged_while_dirty",
        detectedAt: nowIso,
      });
    }
    delete nextItems[purgedItemId];
  }

  for (const purgedFolderId of pull.purgedIds.folders) {
    const matching = nextMutations.filter(
      (m): m is PendingFolderMutation => m.entityKind === "folder" && m.entityId === purgedFolderId,
    );
    const latestUpdate = [...matching]
      .reverse()
      .find((m) => m.op === "update" && m.localFolder !== undefined);
    nextMutations = nextMutations.filter(
      (m) => !(m.entityKind === "folder" && m.entityId === purgedFolderId),
    );
    if (latestUpdate?.localFolder) {
      const copyId = generateId();
      const conflictCopy: Folder = {
        ...latestUpdate.localFolder,
        id: copyId,
        name: latestUpdate.localFolder.name.endsWith(" (Conflict Copy)")
          ? latestUpdate.localFolder.name
          : `${latestUpdate.localFolder.name} (Conflict Copy)`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      nextFolders[copyId] = {
        folder: conflictCopy,
        revision: 1,
        syncSeq: pull.nextCursor,
        deletedAt: null,
      };
      nextMutations.push({
        mutationId: generateId(),
        entityKind: "folder",
        entityId: copyId,
        op: "create",
        baseRevision: 0,
        localFolder: conflictCopy,
        queuedAt: nowIso,
      });
      conflicts.push({
        entityKind: "folder",
        originalId: purgedFolderId,
        conflictCopyId: copyId,
        reason: "purged_while_dirty",
        detectedAt: nowIso,
      });
    }
    delete nextFolders[purgedFolderId];
  }

  for (const purgedTagId of pull.purgedIds.tags) {
    const matching = nextMutations.filter(
      (m): m is PendingTagMutation => m.entityKind === "tag" && m.entityId === purgedTagId,
    );
    const latestUpdate = [...matching]
      .reverse()
      .find((m) => m.op === "update" && m.localTag !== undefined);
    nextMutations = nextMutations.filter(
      (m) => !(m.entityKind === "tag" && m.entityId === purgedTagId),
    );
    if (latestUpdate?.localTag) {
      const copyId = generateId();
      const conflictCopy: Tag = {
        ...latestUpdate.localTag,
        id: copyId,
        name: latestUpdate.localTag.name.endsWith(" (Conflict Copy)")
          ? latestUpdate.localTag.name
          : `${latestUpdate.localTag.name} (Conflict Copy)`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      nextTags[copyId] = {
        tag: conflictCopy,
        revision: 1,
        syncSeq: pull.nextCursor,
        deletedAt: null,
      };
      nextMutations.push({
        mutationId: generateId(),
        entityKind: "tag",
        entityId: copyId,
        op: "create",
        baseRevision: 0,
        localTag: conflictCopy,
        queuedAt: nowIso,
      });
      conflicts.push({
        entityKind: "tag",
        originalId: purgedTagId,
        conflictCopyId: copyId,
        reason: "purged_while_dirty",
        detectedAt: nowIso,
      });
    }
    delete nextTags[purgedTagId];
  }

  return {
    state: {
      lastSyncCursor: Math.max(state.lastSyncCursor, pull.nextCursor),
      items: nextItems,
      folders: nextFolders,
      tags: nextTags,
      pendingMutations: nextMutations,
    },
    conflicts,
  };
}

export function createEmptyVaultState(): LocalVaultState {
  return {
    lastSyncCursor: 0,
    items: {},
    folders: {},
    tags: {},
    pendingMutations: [],
  };
}
