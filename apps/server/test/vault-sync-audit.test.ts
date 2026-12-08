import { SyncResponseSchema, aadItem, decryptJsonWireRecord, type VaultItem } from "@vaultkey/core";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  createClientIdentity,
  createTestConfig,
  createTestHarness,
  makeEncryptedFolderPayload,
  makeEncryptedItemPayload,
  makeEncryptedTagPayload,
} from "./helpers.js";
import { createFaviconAdapter, isPrivateOrReservedIp } from "../src/services/favicon.js";

describe("Vaults, Incremental Sync, Conflicts, Tombstones, Proxies & Zero-Knowledge Audit", () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanup) {
      await cleanup();
      cleanup = null;
    }
  });

  it("supports idempotent client-UUID creates, optimistic revision conflicts, item versions, and monotonic syncSeq pagination", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("sync@example.invalid", "SyncMaster#2026");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const accessToken = reg.json().accessToken as string;
    const vaultId = user.personalVaultId;

    // 1. List vaults
    const vaultsRes = await built.app.inject({
      method: "GET",
      url: "/api/v1/vaults",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(vaultsRes.statusCode).toBe(200);
    expect(vaultsRes.json().vaults).toHaveLength(1);
    expect(vaultsRes.json().vaults[0].id).toBe(vaultId);

    // 2. Create folder, tag, and item with client-generated UUIDs
    const folderPayload = await makeEncryptedFolderPayload(vaultId, user.vaultKey, "Work Folder");
    const tagPayload = await makeEncryptedTagPayload(vaultId, user.vaultKey, "Critical");
    const itemPayload = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
      folderId: folderPayload.id,
      tagIds: [tagPayload.id],
      name: "Work Git Portal",
    });

    const f1 = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/folders`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        id: folderPayload.id,
        parentId: folderPayload.parentId,
        encryptedName: folderPayload.encryptedName,
        nonce: folderPayload.nonce,
      },
    });
    expect(f1.statusCode).toBe(201);

    // Idempotent retry on identical revision=1 folder
    const f1Retry = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/folders`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        id: folderPayload.id,
        parentId: folderPayload.parentId,
        encryptedName: folderPayload.encryptedName,
        nonce: folderPayload.nonce,
      },
    });
    expect(f1Retry.statusCode).toBe(200);
    expect(f1Retry.json().folder.syncSeq).toBe(f1.json().folder.syncSeq);

    // Conflicting payload with same UUID -> 409 ID_CONFLICT
    const otherFolder = await makeEncryptedFolderPayload(
      vaultId,
      user.vaultKey,
      "Different Name",
      folderPayload.id,
    );
    const fConflict = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/folders`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        id: otherFolder.id,
        encryptedName: otherFolder.encryptedName,
        nonce: otherFolder.nonce,
      },
    });
    expect(fConflict.statusCode).toBe(409);
    expect(fConflict.json().error.code).toBe("ID_CONFLICT");

    const t1 = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/tags`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        id: tagPayload.id,
        encryptedName: tagPayload.encryptedName,
        nonce: tagPayload.nonce,
      },
    });
    expect(t1.statusCode).toBe(201);

    const i1 = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/items`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        id: itemPayload.id,
        folderId: itemPayload.folderId,
        type: itemPayload.type,
        encryptedBlob: itemPayload.encryptedBlob,
        nonce: itemPayload.nonce,
      },
    });
    expect(i1.statusCode).toBe(201);
    expect(i1.json().item.revision).toBe(1);

    // 3. Update item -> revision 2 + archives revision 1 in item_versions
    const updatedItemPayload = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
      id: itemPayload.id,
      folderId: folderPayload.id,
      name: "Work Git Portal (Rotated)",
      password: "RotatedPassword#999",
    });

    const putOk = await built.app.inject({
      method: "PUT",
      url: `/api/v1/vaults/${vaultId}/items/${itemPayload.id}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        folderId: updatedItemPayload.folderId,
        type: updatedItemPayload.type,
        encryptedBlob: updatedItemPayload.encryptedBlob,
        nonce: updatedItemPayload.nonce,
        baseRevision: 1,
      },
    });
    expect(putOk.statusCode).toBe(200);
    expect(putOk.json().item.revision).toBe(2);

    // Stale baseRevision=1 -> 409 REVISION_CONFLICT with serverEntity
    const putConflict = await built.app.inject({
      method: "PUT",
      url: `/api/v1/vaults/${vaultId}/items/${itemPayload.id}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        encryptedBlob: updatedItemPayload.encryptedBlob,
        nonce: updatedItemPayload.nonce,
        baseRevision: 1,
      },
    });
    expect(putConflict.statusCode).toBe(409);
    expect(putConflict.json().error.code).toBe("REVISION_CONFLICT");
    expect(putConflict.json().serverEntity.revision).toBe(2);

    // Folder & Tag 409 REVISION_CONFLICT checks
    const folderStale = await built.app.inject({
      method: "PUT",
      url: `/api/v1/vaults/${vaultId}/folders/${folderPayload.id}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        encryptedName: folderPayload.encryptedName,
        nonce: folderPayload.nonce,
        baseRevision: 99,
      },
    });
    expect(folderStale.statusCode).toBe(409);
    expect(folderStale.json().error.code).toBe("REVISION_CONFLICT");

    const tagStale = await built.app.inject({
      method: "PUT",
      url: `/api/v1/vaults/${vaultId}/tags/${tagPayload.id}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        encryptedName: tagPayload.encryptedName,
        nonce: tagPayload.nonce,
        baseRevision: 99,
      },
    });
    expect(tagStale.statusCode).toBe(409);
    expect(tagStale.json().error.code).toBe("REVISION_CONFLICT");

    // Verify item_versions contains revision 1 ciphertext
    const versionsRes = await built.app.inject({
      method: "GET",
      url: `/api/v1/vaults/${vaultId}/items/${itemPayload.id}/versions`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(versionsRes.statusCode).toBe(200);
    expect(versionsRes.json().versions).toHaveLength(1);
    expect(versionsRes.json().versions[0].revision).toBe(1);

    const decryptedV1 = await decryptJsonWireRecord<VaultItem>(
      {
        encryptedBlob: versionsRes.json().versions[0].encryptedBlob,
        nonce: versionsRes.json().versions[0].nonce,
      },
      user.vaultKey,
      aadItem(vaultId, itemPayload.id, "login"),
    );
    expect(decryptedV1.name).toBe("Work Git Portal");

    // 4. Paginated /sync with limit=2 across folder + tag + item
    const page1 = await built.app.inject({
      method: "GET",
      url: `/api/v1/sync?vaultId=${vaultId}&cursor=0&limit=2`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(page1.statusCode).toBe(200);
    const p1Json = SyncResponseSchema.parse(page1.json());
    expect(p1Json.hasMore).toBe(true);
    expect(p1Json.folders.length + p1Json.tags.length + p1Json.items.length).toBe(2);

    const page2 = await built.app.inject({
      method: "GET",
      url: `/api/v1/sync?vaultId=${vaultId}&cursor=${p1Json.nextCursor}&limit=2`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(page2.statusCode).toBe(200);
    const p2Json = SyncResponseSchema.parse(page2.json());
    expect(p2Json.hasMore).toBe(false);
    expect(p2Json.folders.length + p2Json.tags.length + p2Json.items.length).toBe(1);
    expect(p2Json.items[0]?.id).toBe(itemPayload.id);
    expect(p2Json.nextCursor).toBeGreaterThan(p1Json.nextCursor);
  });

  it("handles soft-delete restore, 30-day TRASH_EXPIRED purge, permanent tombstones, and bulk import", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("trash@example.invalid", "TrashMaster#2026");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const accessToken = reg.json().accessToken as string;
    const vaultId = user.personalVaultId;

    const item1 = await makeEncryptedItemPayload(vaultId, user.vaultKey, { name: "Item Restore" });
    const item2 = await makeEncryptedItemPayload(vaultId, user.vaultKey, { name: "Item Expired" });
    const item3 = await makeEncryptedItemPayload(vaultId, user.vaultKey, { name: "Item Purge" });

    for (const it of [item1, item2, item3]) {
      await built.app.inject({
        method: "POST",
        url: `/api/v1/vaults/${vaultId}/items`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {
          id: it.id,
          type: it.type,
          encryptedBlob: it.encryptedBlob,
          nonce: it.nonce,
        },
      });
    }

    // Soft-delete item1 -> restore succeeds
    const trash1 = await built.app.inject({
      method: "DELETE",
      url: `/api/v1/vaults/${vaultId}/items/${item1.id}?baseRevision=1&permanent=false`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(trash1.statusCode).toBe(200);
    expect(trash1.json().item.deletedAt).toBeTruthy();

    const restore1 = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/items/${item1.id}/restore`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(restore1.statusCode).toBe(200);
    expect(restore1.json().item.deletedAt).toBeNull();
    expect(restore1.json().item.revision).toBe(3);

    // Soft-delete item2, backdate deletedAt > 30 days -> restore returns 410 TRASH_EXPIRED & creates tombstone
    await built.app.inject({
      method: "DELETE",
      url: `/api/v1/vaults/${vaultId}/items/${item2.id}?baseRevision=1&permanent=false`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    await prisma.item.update({
      where: { id: item2.id },
      data: { deletedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });

    const restoreExpired = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/items/${item2.id}/restore`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(restoreExpired.statusCode).toBe(410);
    expect(restoreExpired.json().error.code).toBe("TRASH_EXPIRED");

    // Permanent delete item3 -> writes tombstone
    const purge3 = await built.app.inject({
      method: "DELETE",
      url: `/api/v1/vaults/${vaultId}/items/${item3.id}?baseRevision=1&permanent=true`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(purge3.statusCode).toBe(200);
    expect(purge3.json().purged).toBe(true);

    // Pull sync reflects both purged IDs in purgedIds.items
    const syncRes = await built.app.inject({
      method: "GET",
      url: `/api/v1/sync?vaultId=${vaultId}&cursor=0`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const syncBody = SyncResponseSchema.parse(syncRes.json());
    expect(syncBody.purgedIds.items).toContain(item2.id);
    expect(syncBody.purgedIds.items).toContain(item3.id);

    // Bulk import limit (> 500 rejected)
    const tooManyItems = Array.from({ length: 501 }, () => ({
      id: randomUUID(),
      type: "note" as const,
      encryptedBlob: "v1:AAAA",
      nonce: "xchacha20poly1305:BBBB",
    }));
    const overLimit = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/import`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { folders: [], tags: [], items: tooManyItems },
    });
    expect(overLimit.statusCode).toBe(400);

    // Valid bulk import
    const bulkFolder = await makeEncryptedFolderPayload(vaultId, user.vaultKey, "Imported");
    const bulkItem = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
      folderId: bulkFolder.id,
      name: "Imported Entry",
    });
    const importOk = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/import`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        folders: [
          {
            id: bulkFolder.id,
            encryptedName: bulkFolder.encryptedName,
            nonce: bulkFolder.nonce,
          },
        ],
        tags: [],
        items: [
          {
            id: bulkItem.id,
            folderId: bulkItem.folderId,
            type: bulkItem.type,
            encryptedBlob: bulkItem.encryptedBlob,
            nonce: bulkItem.nonce,
          },
        ],
      },
    });
    expect(importOk.statusCode).toBe(201);
    expect(importOk.json().imported).toEqual({ folders: 1, tags: 0, items: 1 });

    // 500-item batched bulk import succeeds quickly
    const items500 = Array.from({ length: 500 }, () => ({
      id: randomUUID(),
      type: "note" as const,
      encryptedBlob: "v1:AAAA",
      nonce: "xchacha20poly1305:BBBB",
    }));
    const batch500 = await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/import`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { folders: [], tags: [], items: items500 },
    });
    expect(batch500.statusCode).toBe(201);
    expect(batch500.json().imported).toEqual({ folders: 0, tags: 0, items: 500 });
  });

  it("enforces HIBP prefix validation, favicon SSRF blocking, and zero plaintext in DB + server logs", async () => {
    const { built, prisma, logs } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const secretMasterPassword = "UltraSecretMasterPass#Audit99!";
    const secretTitle = "UniqueAuditBankTitle-XYZ";
    const secretUsername = "audit.unique.user@bank.invalid";
    const secretPassword = "UniqueBankPassword!Audit99";
    const secretUrl = "https://audit-private-bank.invalid";
    const secretNote = "Audit Confidential Note Content 987654";
    const secretFolderName = "AuditSecretFolderName";
    const secretTagName = "AuditSecretTagName";

    const user = await createClientIdentity("audit@example.invalid", secretMasterPassword);
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const accessToken = reg.json().accessToken as string;
    const vaultId = user.personalVaultId;

    // Setup TOTP so we also verify TOTP secret never appears in logs or plaintext DB
    const totpSetup = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/2fa/totp/setup",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const totpSecret = totpSetup.json().secret as string;

    const folder = await makeEncryptedFolderPayload(vaultId, user.vaultKey, secretFolderName);
    const tag = await makeEncryptedTagPayload(vaultId, user.vaultKey, secretTagName);
    const item = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
      folderId: folder.id,
      tagIds: [tag.id],
      name: secretTitle,
      username: secretUsername,
      password: secretPassword,
      urls: [secretUrl],
      note: secretNote,
    });

    await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/folders`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { id: folder.id, encryptedName: folder.encryptedName, nonce: folder.nonce },
    });
    await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/tags`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { id: tag.id, encryptedName: tag.encryptedName, nonce: tag.nonce },
    });
    await built.app.inject({
      method: "POST",
      url: `/api/v1/vaults/${vaultId}/items`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        id: item.id,
        folderId: item.folderId,
        type: item.type,
        encryptedBlob: item.encryptedBlob,
        nonce: item.nonce,
      },
    });

    // HIBP mock & validation
    const hibpOk = await built.app.inject({
      method: "GET",
      url: "/api/v1/security/hibp/5BAA6",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(hibpOk.statusCode).toBe(200);
    expect(hibpOk.body).toContain("1E4C9B93F3F0682250B6CF8331B7EE68FD8");

    const hibpBad = await built.app.inject({
      method: "GET",
      url: "/api/v1/security/hibp/XYZ",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(hibpBad.statusCode).toBe(400);

    // Favicon mock & SSRF blocklist
    const favOk = await built.app.inject({
      method: "GET",
      url: "/api/v1/proxy/favicon?domain=github.com",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(favOk.statusCode).toBe(200);
    expect(favOk.headers["content-type"]).toBe("image/png");

    for (const ssrfTarget of [
      "localhost",
      "localhost.localdomain",
      "sub.localdomain",
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.1",
      "192.168.1.1",
      "db.internal",
      "router.local",
    ]) {
      const blocked = await built.app.inject({
        method: "GET",
        url: `/api/v1/proxy/favicon?domain=${encodeURIComponent(ssrfTarget)}`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(blocked.statusCode).toBe(400);
      expect(blocked.json().error.code).toBe("SSRF_BLOCKED");
    }

    // IPv6 link-local / site-local / ULA / mapped IPv4 checks
    for (const privIp of [
      "fe80::1",
      "febf:1234::1",
      "fec0::1",
      "feff::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateOrReservedIp(privIp)).toBe(true);
    }
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);

    // Live-mode SVG rejection and streaming 256 KiB cap
    const liveFavicon = createFaviconAdapter(createTestConfig({ faviconMode: "live" }));
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response("<svg></svg>", {
          status: 200,
          headers: { "content-type": "image/svg+xml" },
        });
      await expect(liveFavicon.fetchFavicon("example.com")).rejects.toMatchObject({
        statusCode: 415,
        code: "UNSUPPORTED_FAVICON_TYPE",
      });

      const bigStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(200 * 1024));
          controller.enqueue(new Uint8Array(100 * 1024));
          controller.close();
        },
      });
      globalThis.fetch = async () =>
        new Response(bigStream, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      await expect(liveFavicon.fetchFavicon("example.com")).rejects.toMatchObject({
        statusCode: 413,
        code: "FAVICON_TOO_LARGE",
      });
    } finally {
      globalThis.fetch = origFetch;
    }

    // --- ZERO-KNOWLEDGE AUDIT: DB & LOGS ---
    const dbDump = JSON.stringify(
      await Promise.all([
        prisma.user.findMany(),
        prisma.userKey.findMany(),
        prisma.auth.findMany(),
        prisma.session.findMany(),
        prisma.vault.findMany(),
        prisma.folder.findMany(),
        prisma.item.findMany(),
        prisma.itemVersion.findMany(),
        prisma.tag.findMany(),
        prisma.auditEvent.findMany(),
      ]),
      (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    );
    const combinedLogs = logs.join("\n");

    const forbiddenPlaintexts = [
      secretMasterPassword,
      user.authKeyB64,
      secretTitle,
      secretUsername,
      secretPassword,
      secretUrl,
      secretNote,
      secretFolderName,
      secretTagName,
      totpSecret,
    ];

    for (const secret of forbiddenPlaintexts) {
      expect(dbDump).not.toContain(secret);
      expect(combinedLogs).not.toContain(secret);
    }
  });
});
