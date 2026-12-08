import type { PrismaClient } from "@prisma/client";
import {
  BulkImportRequestSchema,
  CreateFolderRequestSchema,
  CreateItemRequestSchema,
  CreateTagRequestSchema,
  ItemTypeSchema,
  ItemVersionDtoSchema,
  SyncEntityFolderSchema,
  SyncEntityItemSchema,
  SyncEntityTagSchema,
  SyncResponseSchema,
  SyncVaultSchema,
  UpdateFolderRequestSchema,
  UpdateItemRequestSchema,
  UpdateTagRequestSchema,
  type SyncEntityFolder,
  type SyncEntityItem,
  type SyncEntityTag,
} from "@vaultkey/core";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { ServerConfig } from "../config.js";
import { allocateSyncSeqBatch, nextSyncSeq, type DbClient } from "../db.js";
import { buildAuthenticateHook } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function toSyncItem(row: {
  id: string;
  vaultId: string;
  folderId: string | null;
  type: string;
  encryptedBlob: string;
  nonce: string;
  revision: number;
  syncSeq: bigint;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): SyncEntityItem {
  return {
    id: row.id,
    vaultId: row.vaultId,
    folderId: row.folderId,
    type: ItemTypeSchema.parse(row.type),
    encryptedBlob: row.encryptedBlob,
    nonce: row.nonce,
    revision: row.revision,
    syncSeq: Number(row.syncSeq),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

function toSyncFolder(row: {
  id: string;
  vaultId: string;
  parentId: string | null;
  encryptedName: string;
  nonce: string;
  revision: number;
  syncSeq: bigint;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): SyncEntityFolder {
  return {
    id: row.id,
    vaultId: row.vaultId,
    parentId: row.parentId,
    encryptedName: row.encryptedName,
    nonce: row.nonce,
    revision: row.revision,
    syncSeq: Number(row.syncSeq),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

function toSyncTag(row: {
  id: string;
  vaultId: string;
  encryptedName: string;
  nonce: string;
  revision: number;
  syncSeq: bigint;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): SyncEntityTag {
  return {
    id: row.id,
    vaultId: row.vaultId,
    encryptedName: row.encryptedName,
    nonce: row.nonce,
    revision: row.revision,
    syncSeq: Number(row.syncSeq),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

async function assertVaultAccess(
  db: DbClient,
  vaultId: string,
  userId: string,
  requireWrite: boolean,
) {
  const membership = await db.vaultMember.findUnique({
    where: {
      vaultId_userId: { vaultId, userId },
    },
    include: { vault: true },
  });

  if (!membership) {
    throw new AppError(404, "VAULT_NOT_FOUND", "Vault not found.");
  }

  if (requireWrite && membership.role === "viewer") {
    throw new AppError(403, "FORBIDDEN", "Viewer role does not permit vault modifications.");
  }

  return membership;
}

export function registerVaultRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  config: ServerConfig,
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const authenticate = buildAuthenticateHook(prisma, config);

  r.get(
    "/api/v1/vaults",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Vaults"],
        summary: "List all vaults accessible to the authenticated user",
        response: {
          200: z.object({
            vaults: z.array(SyncVaultSchema),
          }),
        },
      },
    },
    async (request) => {
      const memberships = await prisma.vaultMember.findMany({
        where: { userId: request.auth!.userId },
        include: { vault: true },
        orderBy: { createdAt: "asc" },
      });

      return {
        vaults: memberships.map((m) => ({
          id: m.vault.id,
          type: m.vault.type === "shared" ? ("shared" as const) : ("personal" as const),
          encryptedName: m.vault.encryptedName,
          nonce: m.vault.nonce,
          role: m.role as "owner" | "admin" | "editor" | "viewer",
          wrappedVaultKey: m.wrappedVaultKey,
          createdAt: m.vault.createdAt.toISOString(),
          updatedAt: m.vault.updatedAt.toISOString(),
        })),
      };
    },
  );

  r.get(
    "/api/v1/sync",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Sync"],
        summary: "Incremental pull sync ordered by monotonic global syncSeq",
        querystring: z.object({
          vaultId: z.string().uuid(),
          cursor: z.coerce.number().int().min(0).default(0),
          limit: z.coerce.number().int().min(1).max(500).default(200),
        }),
        response: {
          200: SyncResponseSchema,
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, cursor, limit } = request.query;
      const membership = await assertVaultAccess(prisma, vaultId, auth.userId, false);
      const userKeys = await prisma.userKey.findUnique({ where: { userId: auth.userId } });
      if (!userKeys) {
        throw new AppError(404, "KEYS_NOT_FOUND", "User encryption keys not found.");
      }

      const cursorSeq = BigInt(cursor);
      const take = limit + 1;

      const [items, folders, tags, tombstones] = await Promise.all([
        prisma.item.findMany({
          where: { vaultId, syncSeq: { gt: cursorSeq } },
          orderBy: { syncSeq: "asc" },
          take,
        }),
        prisma.folder.findMany({
          where: { vaultId, syncSeq: { gt: cursorSeq } },
          orderBy: { syncSeq: "asc" },
          take,
        }),
        prisma.tag.findMany({
          where: { vaultId, syncSeq: { gt: cursorSeq } },
          orderBy: { syncSeq: "asc" },
          take,
        }),
        prisma.syncTombstone.findMany({
          where: { vaultId, syncSeq: { gt: cursorSeq } },
          orderBy: { syncSeq: "asc" },
          take,
        }),
      ]);

      type SyncEntry =
        | { kind: "item"; seq: bigint; row: (typeof items)[number] }
        | { kind: "folder"; seq: bigint; row: (typeof folders)[number] }
        | { kind: "tag"; seq: bigint; row: (typeof tags)[number] }
        | { kind: "tombstone"; seq: bigint; row: (typeof tombstones)[number] };

      const merged: SyncEntry[] = [
        ...items.map((row) => ({ kind: "item" as const, seq: row.syncSeq, row })),
        ...folders.map((row) => ({ kind: "folder" as const, seq: row.syncSeq, row })),
        ...tags.map((row) => ({ kind: "tag" as const, seq: row.syncSeq, row })),
        ...tombstones.map((row) => ({ kind: "tombstone" as const, seq: row.syncSeq, row })),
      ];

      merged.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));

      const hasMore = merged.length > limit;
      const page = hasMore ? merged.slice(0, limit) : merged;

      const outItems: SyncEntityItem[] = [];
      const outFolders: SyncEntityFolder[] = [];
      const outTags: SyncEntityTag[] = [];
      const purgedItems: string[] = [];
      const purgedFolders: string[] = [];
      const purgedTags: string[] = [];

      for (const entry of page) {
        if (entry.kind === "item") {
          outItems.push(toSyncItem(entry.row));
        } else if (entry.kind === "folder") {
          outFolders.push(toSyncFolder(entry.row));
        } else if (entry.kind === "tag") {
          outTags.push(toSyncTag(entry.row));
        } else {
          if (entry.row.entityType === "item") {
            purgedItems.push(entry.row.entityId);
          } else if (entry.row.entityType === "folder") {
            purgedFolders.push(entry.row.entityId);
          } else if (entry.row.entityType === "tag") {
            purgedTags.push(entry.row.entityId);
          }
        }
      }

      const lastEntry = page[page.length - 1];
      const nextCursor = lastEntry ? Number(lastEntry.seq) : cursor;

      return {
        serverTime: new Date().toISOString(),
        nextCursor,
        hasMore,
        vault: {
          id: membership.vault.id,
          type: membership.vault.type === "shared" ? ("shared" as const) : ("personal" as const),
          encryptedName: membership.vault.encryptedName,
          nonce: membership.vault.nonce,
          role: membership.role as "owner" | "admin" | "editor" | "viewer",
          wrappedVaultKey: membership.wrappedVaultKey,
          createdAt: membership.vault.createdAt.toISOString(),
          updatedAt: membership.vault.updatedAt.toISOString(),
        },
        keys: {
          kdfAlgorithm: "argon2id" as const,
          kdfMemoryKiB: userKeys.kdfMemoryKib,
          kdfIterations: userKeys.kdfIterations,
          kdfParallelism: 1 as const,
          salt: userKeys.salt,
          wrappedVaultKey: userKeys.wrappedVaultKey,
          wrappedVaultKeyByRecovery: userKeys.wrappedVaultKeyByRecovery,
          publicKey: userKeys.publicKey,
          wrappedPrivateKey: userKeys.wrappedPrivateKey,
          keyVersion: userKeys.keyVersion,
        },
        items: outItems,
        folders: outFolders,
        tags: outTags,
        purgedIds: {
          items: purgedItems,
          folders: purgedFolders,
          tags: purgedTags,
        },
      };
    },
  );

  // --- Items CRUD ---

  r.post(
    "/api/v1/vaults/:vaultId/items",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Items"],
        summary:
          "Create an encrypted item using a client-generated UUID (idempotent on matching retry)",
        params: z.object({ vaultId: z.string().uuid() }),
        body: CreateItemRequestSchema,
        response: {
          200: z.object({ item: SyncEntityItemSchema }),
          201: z.object({ item: SyncEntityItemSchema }),
        },
      },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { vaultId } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const outcome = await prisma.$transaction(async (tx) => {
        const existing = await tx.item.findUnique({ where: { id: request.body.id } });
        if (existing) {
          if (
            existing.vaultId === vaultId &&
            existing.revision === 1 &&
            existing.type === request.body.type &&
            existing.encryptedBlob === request.body.encryptedBlob &&
            existing.nonce === request.body.nonce
          ) {
            return { idempotent: true, row: existing };
          }
          throw new AppError(409, "ID_CONFLICT", "An item with this UUID already exists.");
        }

        const syncSeq = await nextSyncSeq(tx);
        const created = await tx.item.create({
          data: {
            id: request.body.id,
            vaultId,
            folderId: request.body.folderId ?? null,
            type: request.body.type,
            encryptedBlob: request.body.encryptedBlob,
            nonce: request.body.nonce,
            revision: 1,
            syncSeq,
          },
        });
        return { idempotent: false, row: created };
      });

      return reply.status(outcome.idempotent ? 200 : 201).send({
        item: toSyncItem(outcome.row),
      });
    },
  );

  r.put(
    "/api/v1/vaults/:vaultId/items/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Items"],
        summary:
          "Update an encrypted item with optimistic baseRevision check and version history archive",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        body: UpdateItemRequestSchema,
        response: {
          200: z.object({ item: SyncEntityItemSchema }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const updated = await prisma.$transaction(async (tx) => {
        const current = await tx.item.findFirst({ where: { id, vaultId } });
        if (!current) {
          throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
        }
        if (current.revision !== request.body.baseRevision) {
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Item revision conflict detected.",
            { expectedRevision: current.revision, receivedBaseRevision: request.body.baseRevision },
            { serverEntity: toSyncItem(current) },
          );
        }

        const syncSeq = await nextSyncSeq(tx);
        const updatedCount = await tx.item.updateMany({
          where: {
            id: current.id,
            vaultId,
            revision: request.body.baseRevision,
          },
          data: {
            folderId:
              request.body.folderId !== undefined ? request.body.folderId : current.folderId,
            type: request.body.type ?? current.type,
            encryptedBlob: request.body.encryptedBlob,
            nonce: request.body.nonce,
            revision: request.body.baseRevision + 1,
            syncSeq,
          },
        });

        if (updatedCount.count !== 1) {
          const latest = await tx.item.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Item revision conflict detected.",
            { expectedRevision: latest.revision, receivedBaseRevision: request.body.baseRevision },
            { serverEntity: toSyncItem(latest) },
          );
        }

        await tx.itemVersion.create({
          data: {
            itemId: current.id,
            vaultId: current.vaultId,
            revision: current.revision,
            encryptedBlob: current.encryptedBlob,
            nonce: current.nonce,
          },
        });

        return tx.item.findUniqueOrThrow({ where: { id: current.id } });
      });

      return { item: toSyncItem(updated) };
    },
  );

  r.delete(
    "/api/v1/vaults/:vaultId/items/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Items"],
        summary: "Soft-delete (trash) or permanently purge an item",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        querystring: z.object({
          baseRevision: z.coerce.number().int().min(1),
          permanent: z
            .enum(["true", "false"])
            .optional()
            .default("false")
            .transform((v) => v === "true"),
        }),
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      const { baseRevision, permanent } = request.query;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      return prisma.$transaction(async (tx) => {
        const current = await tx.item.findFirst({ where: { id, vaultId } });
        if (!current) {
          throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
        }
        if (current.revision !== baseRevision) {
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Item revision conflict detected.",
            { expectedRevision: current.revision, receivedBaseRevision: baseRevision },
            { serverEntity: toSyncItem(current) },
          );
        }

        const syncSeq = await nextSyncSeq(tx);
        if (permanent) {
          const deleted = await tx.item.deleteMany({
            where: { id: current.id, vaultId, revision: baseRevision },
          });
          if (deleted.count !== 1) {
            const latest = await tx.item.findFirst({ where: { id, vaultId } });
            if (!latest) {
              throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
            }
            throw new AppError(
              409,
              "REVISION_CONFLICT",
              "Item revision conflict detected.",
              { expectedRevision: latest.revision, receivedBaseRevision: baseRevision },
              { serverEntity: toSyncItem(latest) },
            );
          }
          await tx.syncTombstone.create({
            data: {
              vaultId,
              entityType: "item",
              entityId: current.id,
              syncSeq,
            },
          });
          return { purged: true, entityId: current.id, syncSeq: Number(syncSeq) };
        }

        const trashedCount = await tx.item.updateMany({
          where: { id: current.id, vaultId, revision: baseRevision },
          data: {
            deletedAt: new Date(),
            revision: baseRevision + 1,
            syncSeq,
          },
        });
        if (trashedCount.count !== 1) {
          const latest = await tx.item.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Item revision conflict detected.",
            { expectedRevision: latest.revision, receivedBaseRevision: baseRevision },
            { serverEntity: toSyncItem(latest) },
          );
        }
        const trashed = await tx.item.findUniqueOrThrow({ where: { id: current.id } });
        return { purged: false, item: toSyncItem(trashed) };
      });
    },
  );

  r.post(
    "/api/v1/vaults/:vaultId/items/:id/restore",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Items"],
        summary: "Restore a trashed item within the 30-day retention window",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        response: {
          200: z.object({ item: SyncEntityItemSchema }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const current = await prisma.item.findFirst({ where: { id, vaultId } });
      if (!current) {
        throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
      }
      if (!current.deletedAt) {
        throw new AppError(400, "ITEM_NOT_DELETED", "Item is not in the trash.");
      }

      const ageMs = Date.now() - current.deletedAt.getTime();
      if (ageMs > TRASH_RETENTION_MS) {
        await prisma.$transaction(async (tx) => {
          const syncSeq = await nextSyncSeq(tx);
          const deleted = await tx.item.deleteMany({
            where: {
              id: current.id,
              vaultId,
              revision: current.revision,
              deletedAt: { not: null },
            },
          });
          if (deleted.count === 1) {
            await tx.syncTombstone.create({
              data: {
                vaultId,
                entityType: "item",
                entityId: current.id,
                syncSeq,
              },
            });
          }
        });
        throw new AppError(
          410,
          "TRASH_EXPIRED",
          "Item exceeded the 30-day trash retention period and has been permanently purged.",
        );
      }

      const restored = await prisma.$transaction(async (tx) => {
        const syncSeq = await nextSyncSeq(tx);
        const restoredCount = await tx.item.updateMany({
          where: {
            id: current.id,
            vaultId,
            revision: current.revision,
            deletedAt: { not: null },
          },
          data: {
            deletedAt: null,
            revision: current.revision + 1,
            syncSeq,
          },
        });
        if (restoredCount.count !== 1) {
          const latest = await tx.item.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
          }
          if (!latest.deletedAt) {
            throw new AppError(400, "ITEM_NOT_DELETED", "Item is not in the trash.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Item revision conflict detected during restore.",
            { expectedRevision: latest.revision, receivedBaseRevision: current.revision },
            { serverEntity: toSyncItem(latest) },
          );
        }
        return tx.item.findUniqueOrThrow({ where: { id: current.id } });
      });

      return { item: toSyncItem(restored) };
    },
  );

  r.get(
    "/api/v1/vaults/:vaultId/items/:id/versions",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Items"],
        summary: "List encrypted historical versions of an item",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        response: {
          200: z.object({
            versions: z.array(ItemVersionDtoSchema),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, false);

      const item = await prisma.item.findFirst({ where: { id, vaultId }, select: { id: true } });
      if (!item) {
        throw new AppError(404, "ITEM_NOT_FOUND", "Item not found.");
      }

      const versions = await prisma.itemVersion.findMany({
        where: { itemId: id, vaultId },
        orderBy: { revision: "desc" },
      });

      return {
        versions: versions.map((v) => ({
          id: v.id,
          itemId: v.itemId,
          vaultId: v.vaultId,
          revision: v.revision,
          encryptedBlob: v.encryptedBlob,
          nonce: v.nonce,
          createdAt: v.createdAt.toISOString(),
        })),
      };
    },
  );

  // --- Folders CRUD ---

  r.post(
    "/api/v1/vaults/:vaultId/folders",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Folders"],
        summary: "Create an encrypted folder using a client-generated UUID",
        params: z.object({ vaultId: z.string().uuid() }),
        body: CreateFolderRequestSchema,
        response: {
          200: z.object({ folder: SyncEntityFolderSchema }),
          201: z.object({ folder: SyncEntityFolderSchema }),
        },
      },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { vaultId } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const outcome = await prisma.$transaction(async (tx) => {
        const existing = await tx.folder.findUnique({ where: { id: request.body.id } });
        if (existing) {
          if (
            existing.vaultId === vaultId &&
            existing.revision === 1 &&
            existing.encryptedName === request.body.encryptedName &&
            existing.nonce === request.body.nonce
          ) {
            return { idempotent: true, row: existing };
          }
          throw new AppError(409, "ID_CONFLICT", "A folder with this UUID already exists.");
        }

        const syncSeq = await nextSyncSeq(tx);
        const created = await tx.folder.create({
          data: {
            id: request.body.id,
            vaultId,
            parentId: request.body.parentId ?? null,
            encryptedName: request.body.encryptedName,
            nonce: request.body.nonce,
            revision: 1,
            syncSeq,
          },
        });
        return { idempotent: false, row: created };
      });

      return reply.status(outcome.idempotent ? 200 : 201).send({
        folder: toSyncFolder(outcome.row),
      });
    },
  );

  r.put(
    "/api/v1/vaults/:vaultId/folders/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Folders"],
        summary: "Update an encrypted folder with optimistic baseRevision check",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        body: UpdateFolderRequestSchema,
        response: {
          200: z.object({ folder: SyncEntityFolderSchema }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const updated = await prisma.$transaction(async (tx) => {
        const current = await tx.folder.findFirst({ where: { id, vaultId } });
        if (!current) {
          throw new AppError(404, "FOLDER_NOT_FOUND", "Folder not found.");
        }
        if (current.revision !== request.body.baseRevision) {
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Folder revision conflict detected.",
            { expectedRevision: current.revision, receivedBaseRevision: request.body.baseRevision },
            { serverEntity: toSyncFolder(current) },
          );
        }

        const syncSeq = await nextSyncSeq(tx);
        const updatedCount = await tx.folder.updateMany({
          where: {
            id: current.id,
            vaultId,
            revision: request.body.baseRevision,
          },
          data: {
            parentId:
              request.body.parentId !== undefined ? request.body.parentId : current.parentId,
            encryptedName: request.body.encryptedName,
            nonce: request.body.nonce,
            revision: request.body.baseRevision + 1,
            syncSeq,
          },
        });
        if (updatedCount.count !== 1) {
          const latest = await tx.folder.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "FOLDER_NOT_FOUND", "Folder not found.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Folder revision conflict detected.",
            { expectedRevision: latest.revision, receivedBaseRevision: request.body.baseRevision },
            { serverEntity: toSyncFolder(latest) },
          );
        }
        return tx.folder.findUniqueOrThrow({ where: { id: current.id } });
      });

      return { folder: toSyncFolder(updated) };
    },
  );

  r.delete(
    "/api/v1/vaults/:vaultId/folders/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Folders"],
        summary: "Soft-delete or permanently purge a folder",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        querystring: z.object({
          baseRevision: z.coerce.number().int().min(1),
          permanent: z
            .enum(["true", "false"])
            .optional()
            .default("false")
            .transform((v) => v === "true"),
        }),
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      const { baseRevision, permanent } = request.query;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      return prisma.$transaction(async (tx) => {
        const current = await tx.folder.findFirst({ where: { id, vaultId } });
        if (!current) {
          throw new AppError(404, "FOLDER_NOT_FOUND", "Folder not found.");
        }
        if (current.revision !== baseRevision) {
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Folder revision conflict detected.",
            { expectedRevision: current.revision, receivedBaseRevision: baseRevision },
            { serverEntity: toSyncFolder(current) },
          );
        }

        const syncSeq = await nextSyncSeq(tx);
        if (permanent) {
          const deleted = await tx.folder.deleteMany({
            where: { id: current.id, vaultId, revision: baseRevision },
          });
          if (deleted.count !== 1) {
            const latest = await tx.folder.findFirst({ where: { id, vaultId } });
            if (!latest) {
              throw new AppError(404, "FOLDER_NOT_FOUND", "Folder not found.");
            }
            throw new AppError(
              409,
              "REVISION_CONFLICT",
              "Folder revision conflict detected.",
              { expectedRevision: latest.revision, receivedBaseRevision: baseRevision },
              { serverEntity: toSyncFolder(latest) },
            );
          }
          await tx.syncTombstone.create({
            data: {
              vaultId,
              entityType: "folder",
              entityId: current.id,
              syncSeq,
            },
          });
          return { purged: true, entityId: current.id, syncSeq: Number(syncSeq) };
        }

        const trashedCount = await tx.folder.updateMany({
          where: { id: current.id, vaultId, revision: baseRevision },
          data: {
            deletedAt: new Date(),
            revision: baseRevision + 1,
            syncSeq,
          },
        });
        if (trashedCount.count !== 1) {
          const latest = await tx.folder.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "FOLDER_NOT_FOUND", "Folder not found.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Folder revision conflict detected.",
            { expectedRevision: latest.revision, receivedBaseRevision: baseRevision },
            { serverEntity: toSyncFolder(latest) },
          );
        }
        const trashed = await tx.folder.findUniqueOrThrow({ where: { id: current.id } });
        return { purged: false, folder: toSyncFolder(trashed) };
      });
    },
  );

  // --- Tags CRUD ---

  r.post(
    "/api/v1/vaults/:vaultId/tags",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Tags"],
        summary: "Create an encrypted tag using a client-generated UUID",
        params: z.object({ vaultId: z.string().uuid() }),
        body: CreateTagRequestSchema,
        response: {
          200: z.object({ tag: SyncEntityTagSchema }),
          201: z.object({ tag: SyncEntityTagSchema }),
        },
      },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { vaultId } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const outcome = await prisma.$transaction(async (tx) => {
        const existing = await tx.tag.findUnique({ where: { id: request.body.id } });
        if (existing) {
          if (
            existing.vaultId === vaultId &&
            existing.revision === 1 &&
            existing.encryptedName === request.body.encryptedName &&
            existing.nonce === request.body.nonce
          ) {
            return { idempotent: true, row: existing };
          }
          throw new AppError(409, "ID_CONFLICT", "A tag with this UUID already exists.");
        }

        const syncSeq = await nextSyncSeq(tx);
        const created = await tx.tag.create({
          data: {
            id: request.body.id,
            vaultId,
            encryptedName: request.body.encryptedName,
            nonce: request.body.nonce,
            revision: 1,
            syncSeq,
          },
        });
        return { idempotent: false, row: created };
      });

      return reply.status(outcome.idempotent ? 200 : 201).send({
        tag: toSyncTag(outcome.row),
      });
    },
  );

  r.put(
    "/api/v1/vaults/:vaultId/tags/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Tags"],
        summary: "Update an encrypted tag with optimistic baseRevision check",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        body: UpdateTagRequestSchema,
        response: {
          200: z.object({ tag: SyncEntityTagSchema }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const updated = await prisma.$transaction(async (tx) => {
        const current = await tx.tag.findFirst({ where: { id, vaultId } });
        if (!current) {
          throw new AppError(404, "TAG_NOT_FOUND", "Tag not found.");
        }
        if (current.revision !== request.body.baseRevision) {
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Tag revision conflict detected.",
            { expectedRevision: current.revision, receivedBaseRevision: request.body.baseRevision },
            { serverEntity: toSyncTag(current) },
          );
        }

        const syncSeq = await nextSyncSeq(tx);
        const updatedCount = await tx.tag.updateMany({
          where: {
            id: current.id,
            vaultId,
            revision: request.body.baseRevision,
          },
          data: {
            encryptedName: request.body.encryptedName,
            nonce: request.body.nonce,
            revision: request.body.baseRevision + 1,
            syncSeq,
          },
        });
        if (updatedCount.count !== 1) {
          const latest = await tx.tag.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "TAG_NOT_FOUND", "Tag not found.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Tag revision conflict detected.",
            { expectedRevision: latest.revision, receivedBaseRevision: request.body.baseRevision },
            { serverEntity: toSyncTag(latest) },
          );
        }
        return tx.tag.findUniqueOrThrow({ where: { id: current.id } });
      });

      return { tag: toSyncTag(updated) };
    },
  );

  r.delete(
    "/api/v1/vaults/:vaultId/tags/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Tags"],
        summary: "Soft-delete or permanently purge a tag",
        params: z.object({
          vaultId: z.string().uuid(),
          id: z.string().uuid(),
        }),
        querystring: z.object({
          baseRevision: z.coerce.number().int().min(1),
          permanent: z
            .enum(["true", "false"])
            .optional()
            .default("false")
            .transform((v) => v === "true"),
        }),
      },
    },
    async (request) => {
      const auth = request.auth!;
      const { vaultId, id } = request.params;
      const { baseRevision, permanent } = request.query;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      return prisma.$transaction(async (tx) => {
        const current = await tx.tag.findFirst({ where: { id, vaultId } });
        if (!current) {
          throw new AppError(404, "TAG_NOT_FOUND", "Tag not found.");
        }
        if (current.revision !== baseRevision) {
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Tag revision conflict detected.",
            { expectedRevision: current.revision, receivedBaseRevision: baseRevision },
            { serverEntity: toSyncTag(current) },
          );
        }

        const syncSeq = await nextSyncSeq(tx);
        if (permanent) {
          const deleted = await tx.tag.deleteMany({
            where: { id: current.id, vaultId, revision: baseRevision },
          });
          if (deleted.count !== 1) {
            const latest = await tx.tag.findFirst({ where: { id, vaultId } });
            if (!latest) {
              throw new AppError(404, "TAG_NOT_FOUND", "Tag not found.");
            }
            throw new AppError(
              409,
              "REVISION_CONFLICT",
              "Tag revision conflict detected.",
              { expectedRevision: latest.revision, receivedBaseRevision: baseRevision },
              { serverEntity: toSyncTag(latest) },
            );
          }
          await tx.syncTombstone.create({
            data: {
              vaultId,
              entityType: "tag",
              entityId: current.id,
              syncSeq,
            },
          });
          return { purged: true, entityId: current.id, syncSeq: Number(syncSeq) };
        }

        const trashedCount = await tx.tag.updateMany({
          where: { id: current.id, vaultId, revision: baseRevision },
          data: {
            deletedAt: new Date(),
            revision: baseRevision + 1,
            syncSeq,
          },
        });
        if (trashedCount.count !== 1) {
          const latest = await tx.tag.findFirst({ where: { id, vaultId } });
          if (!latest) {
            throw new AppError(404, "TAG_NOT_FOUND", "Tag not found.");
          }
          throw new AppError(
            409,
            "REVISION_CONFLICT",
            "Tag revision conflict detected.",
            { expectedRevision: latest.revision, receivedBaseRevision: baseRevision },
            { serverEntity: toSyncTag(latest) },
          );
        }
        const trashed = await tx.tag.findUniqueOrThrow({ where: { id: current.id } });
        return { purged: false, tag: toSyncTag(trashed) };
      });
    },
  );

  // --- Bulk Import ---

  r.post(
    "/api/v1/vaults/:vaultId/import",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Vaults"],
        summary: "Transactional bulk import of encrypted folders, tags, and up to 500 items",
        params: z.object({ vaultId: z.string().uuid() }),
        body: BulkImportRequestSchema,
        response: {
          201: z.object({
            imported: z.object({
              folders: z.number().int().nonnegative(),
              tags: z.number().int().nonnegative(),
              items: z.number().int().nonnegative(),
            }),
          }),
        },
      },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { vaultId } = request.params;
      await assertVaultAccess(prisma, vaultId, auth.userId, true);

      const { folders, tags, items } = request.body;

      const counts = await prisma.$transaction(
        async (tx) => {
          const folderIds = folders.map((f) => f.id);
          const tagIds = tags.map((t) => t.id);
          const itemIds = items.map((it) => it.id);

          const [existingFolders, existingTags, existingItems] = await Promise.all([
            folderIds.length > 0
              ? tx.folder.findMany({ where: { id: { in: folderIds } } })
              : Promise.resolve([]),
            tagIds.length > 0
              ? tx.tag.findMany({ where: { id: { in: tagIds } } })
              : Promise.resolve([]),
            itemIds.length > 0
              ? tx.item.findMany({ where: { id: { in: itemIds } } })
              : Promise.resolve([]),
          ]);

          const existingFolderMap = new Map(existingFolders.map((f) => [f.id, f]));
          const existingTagMap = new Map(existingTags.map((t) => [t.id, t]));
          const existingItemMap = new Map(existingItems.map((it) => [it.id, it]));

          const seenFolderMap = new Map<string, (typeof folders)[number]>();
          const toCreateFolders: Array<(typeof folders)[number]> = [];
          for (const f of folders) {
            const existing = existingFolderMap.get(f.id);
            if (existing) {
              if (
                existing.vaultId === vaultId &&
                existing.revision === 1 &&
                existing.encryptedName === f.encryptedName &&
                existing.nonce === f.nonce
              ) {
                continue;
              }
              throw new AppError(409, "ID_CONFLICT", `Folder UUID conflict during import: ${f.id}`);
            }
            const seen = seenFolderMap.get(f.id);
            if (seen) {
              if (seen.encryptedName === f.encryptedName && seen.nonce === f.nonce) {
                continue;
              }
              throw new AppError(409, "ID_CONFLICT", `Folder UUID conflict during import: ${f.id}`);
            }
            seenFolderMap.set(f.id, f);
            toCreateFolders.push(f);
          }

          const seenTagMap = new Map<string, (typeof tags)[number]>();
          const toCreateTags: Array<(typeof tags)[number]> = [];
          for (const t of tags) {
            const existing = existingTagMap.get(t.id);
            if (existing) {
              if (
                existing.vaultId === vaultId &&
                existing.revision === 1 &&
                existing.encryptedName === t.encryptedName &&
                existing.nonce === t.nonce
              ) {
                continue;
              }
              throw new AppError(409, "ID_CONFLICT", `Tag UUID conflict during import: ${t.id}`);
            }
            const seen = seenTagMap.get(t.id);
            if (seen) {
              if (seen.encryptedName === t.encryptedName && seen.nonce === t.nonce) {
                continue;
              }
              throw new AppError(409, "ID_CONFLICT", `Tag UUID conflict during import: ${t.id}`);
            }
            seenTagMap.set(t.id, t);
            toCreateTags.push(t);
          }

          const seenItemMap = new Map<string, (typeof items)[number]>();
          const toCreateItems: Array<(typeof items)[number]> = [];
          for (const it of items) {
            const existing = existingItemMap.get(it.id);
            if (existing) {
              if (
                existing.vaultId === vaultId &&
                existing.revision === 1 &&
                existing.type === it.type &&
                existing.encryptedBlob === it.encryptedBlob &&
                existing.nonce === it.nonce
              ) {
                continue;
              }
              throw new AppError(409, "ID_CONFLICT", `Item UUID conflict during import: ${it.id}`);
            }
            const seen = seenItemMap.get(it.id);
            if (seen) {
              if (
                seen.type === it.type &&
                seen.encryptedBlob === it.encryptedBlob &&
                seen.nonce === it.nonce
              ) {
                continue;
              }
              throw new AppError(409, "ID_CONFLICT", `Item UUID conflict during import: ${it.id}`);
            }
            seenItemMap.set(it.id, it);
            toCreateItems.push(it);
          }

          const totalToCreate = toCreateFolders.length + toCreateTags.length + toCreateItems.length;
          const seqs = await allocateSyncSeqBatch(tx, totalToCreate);
          let seqCursor = 0;

          if (toCreateFolders.length > 0) {
            await tx.folder.createMany({
              data: toCreateFolders.map((f) => ({
                id: f.id,
                vaultId,
                parentId: f.parentId ?? null,
                encryptedName: f.encryptedName,
                nonce: f.nonce,
                revision: 1,
                syncSeq: seqs[seqCursor++]!,
              })),
            });
          }

          if (toCreateTags.length > 0) {
            await tx.tag.createMany({
              data: toCreateTags.map((t) => ({
                id: t.id,
                vaultId,
                encryptedName: t.encryptedName,
                nonce: t.nonce,
                revision: 1,
                syncSeq: seqs[seqCursor++]!,
              })),
            });
          }

          if (toCreateItems.length > 0) {
            await tx.item.createMany({
              data: toCreateItems.map((it) => ({
                id: it.id,
                vaultId,
                folderId: it.folderId ?? null,
                type: it.type,
                encryptedBlob: it.encryptedBlob,
                nonce: it.nonce,
                revision: 1,
                syncSeq: seqs[seqCursor++]!,
              })),
            });
          }

          await tx.auditEvent.create({
            data: {
              userId: auth.userId,
              sessionId: auth.sessionId,
              vaultId,
              eventType: "BULK_IMPORT",
              metadata: {
                folders: toCreateFolders.length,
                tags: toCreateTags.length,
                items: toCreateItems.length,
              },
            },
          });

          return {
            folders: toCreateFolders.length,
            tags: toCreateTags.length,
            items: toCreateItems.length,
          };
        },
        { timeout: 30000 },
      );

      return reply.status(201).send({ imported: counts });
    },
  );
}
