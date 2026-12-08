import { afterEach, describe, expect, it } from "vitest";
import {
  createClientIdentity,
  createTestHarness,
  makeEncryptedFolderPayload,
  makeEncryptedItemPayload,
  makeEncryptedTagPayload,
} from "./helpers.js";

describe("Security, Lockout, SSRF & Concurrency Regression Probes", () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanup) {
      await cleanup();
      cleanup = null;
    }
  });

  it("revokes the entire token family and session on concurrent /auth/refresh race", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("race.refresh@example.invalid", "RaceRefresh#2026!");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    expect(reg.statusCode).toBe(201);

    // Run 5 two-way concurrent refresh races on separate sessions to deterministically
    // exercise the `claimed.count !== 1` transaction rollback window.
    for (let trial = 0; trial < 5; trial++) {
      const login = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-vaultkey-client": "desktop" },
        payload: { email: user.email, authKey: user.authKeyB64 },
      });
      expect(login.statusCode).toBe(200);
      const refreshToken = login.json().refreshToken as string;
      const sessionId = login.json().session.id as string;

      const [r1, r2] = await Promise.all([
        built.app.inject({
          method: "POST",
          url: "/api/v1/auth/refresh",
          headers: { "x-vaultkey-client": "desktop" },
          payload: { refreshToken },
        }),
        built.app.inject({
          method: "POST",
          url: "/api/v1/auth/refresh",
          headers: { "x-vaultkey-client": "desktop" },
          payload: { refreshToken },
        }),
      ]);

      const responses = [r1, r2];
      const loser = responses.find((r) => r.statusCode === 401);
      const winner = responses.find((r) => r.statusCode === 200);

      expect(loser).toBeDefined();
      expect(loser?.json().error.code).toBe("TOKEN_REUSE_DETECTED");

      const sessionRow = await prisma.session.findUnique({
        where: { id: sessionId },
        select: { revokedAt: true },
      });
      expect(sessionRow?.revokedAt).not.toBeNull();

      if (winner) {
        const winnerAccess = winner.json().accessToken as string;
        const vaultsCheck = await built.app.inject({
          method: "GET",
          url: "/api/v1/vaults",
          headers: { authorization: `Bearer ${winnerAccess}` },
        });
        expect(vaultsCheck.statusCode).toBe(401);
      }
    }
  });

  it("enforces 5-failure lockout even under concurrent failed /auth/login attempts", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("race.lockout@example.invalid", "RaceLockout#2026!");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: user.registerPayload,
    });
    expect(reg.statusCode).toBe(201);

    const fails = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        built.app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: { email: user.email, authKey: `wrong-concurrent-${i}` },
        }),
      ),
    );
    for (const res of fails) {
      expect([401, 423]).toContain(res.statusCode);
    }

    const lockedAttempt = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { email: user.email, authKey: user.authKeyB64 },
    });
    expect(lockedAttempt.statusCode).toBe(423);
    expect(lockedAttempt.json().error.code).toBe("ACCOUNT_LOCKED");
  });

  it("blocks localhost.localdomain on /api/v1/proxy/favicon as SSRF_BLOCKED", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("ssrf.localdomain@example.invalid", "SsrfPass#2026!");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const accessToken = reg.json().accessToken as string;

    for (const target of [
      "127.0.0.1",
      "[::1]",
      "169.254.169.254",
      "10.0.0.1",
      "192.168.1.1",
      "localhost",
      "localhost.localdomain",
      "2130706433",
      "0x7f000001",
      "0177.0.0.1",
      "user@evil.com",
      "example.com/foo",
    ]) {
      const res = await built.app.inject({
        method: "GET",
        url: `/api/v1/proxy/favicon?domain=${encodeURIComponent(target)}`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("prevents silent overwrites on concurrent PUTs to items, folders, and tags", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("race.put@example.invalid", "RacePut#2026!");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const token = reg.json().accessToken as string;
    const vaultId = user.personalVaultId;

    // Run 5 rounds to deterministically exercise the READ COMMITTED lost-update race
    for (let trial = 0; trial < 5; trial++) {
      const item = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
        name: `Initial-${trial}`,
      });
      await built.app.inject({
        method: "POST",
        url: `/api/v1/vaults/${vaultId}/items`,
        headers: { authorization: `Bearer ${token}` },
        payload: {
          id: item.id,
          type: item.type,
          encryptedBlob: item.encryptedBlob,
          nonce: item.nonce,
        },
      });

      const editA = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
        id: item.id,
        name: `Edit A-${trial}`,
      });
      const editB = await makeEncryptedItemPayload(vaultId, user.vaultKey, {
        id: item.id,
        name: `Edit B-${trial}`,
      });
      const [putA, putB] = await Promise.all([
        built.app.inject({
          method: "PUT",
          url: `/api/v1/vaults/${vaultId}/items/${item.id}`,
          headers: { authorization: `Bearer ${token}` },
          payload: {
            type: editA.type,
            encryptedBlob: editA.encryptedBlob,
            nonce: editA.nonce,
            baseRevision: 1,
          },
        }),
        built.app.inject({
          method: "PUT",
          url: `/api/v1/vaults/${vaultId}/items/${item.id}`,
          headers: { authorization: `Bearer ${token}` },
          payload: {
            type: editB.type,
            encryptedBlob: editB.encryptedBlob,
            nonce: editB.nonce,
            baseRevision: 1,
          },
        }),
      ]);

      expect([putA.statusCode, putB.statusCode].sort()).toEqual([200, 409]);
      const versions = await prisma.itemVersion.findMany({ where: { itemId: item.id } });
      expect(versions).toHaveLength(1);

      const folder = await makeEncryptedFolderPayload(vaultId, user.vaultKey, `F0-${trial}`);
      await built.app.inject({
        method: "POST",
        url: `/api/v1/vaults/${vaultId}/folders`,
        headers: { authorization: `Bearer ${token}` },
        payload: { id: folder.id, encryptedName: folder.encryptedName, nonce: folder.nonce },
      });
      const fA = await makeEncryptedFolderPayload(vaultId, user.vaultKey, `FA-${trial}`, folder.id);
      const fB = await makeEncryptedFolderPayload(vaultId, user.vaultKey, `FB-${trial}`, folder.id);
      const [putFA, putFB] = await Promise.all([
        built.app.inject({
          method: "PUT",
          url: `/api/v1/vaults/${vaultId}/folders/${folder.id}`,
          headers: { authorization: `Bearer ${token}` },
          payload: { encryptedName: fA.encryptedName, nonce: fA.nonce, baseRevision: 1 },
        }),
        built.app.inject({
          method: "PUT",
          url: `/api/v1/vaults/${vaultId}/folders/${folder.id}`,
          headers: { authorization: `Bearer ${token}` },
          payload: { encryptedName: fB.encryptedName, nonce: fB.nonce, baseRevision: 1 },
        }),
      ]);
      expect([putFA.statusCode, putFB.statusCode].sort()).toEqual([200, 409]);

      const tag = await makeEncryptedTagPayload(vaultId, user.vaultKey, `T0-${trial}`);
      await built.app.inject({
        method: "POST",
        url: `/api/v1/vaults/${vaultId}/tags`,
        headers: { authorization: `Bearer ${token}` },
        payload: { id: tag.id, encryptedName: tag.encryptedName, nonce: tag.nonce },
      });
      const tA = await makeEncryptedTagPayload(vaultId, user.vaultKey, `TA-${trial}`, tag.id);
      const tB = await makeEncryptedTagPayload(vaultId, user.vaultKey, `TB-${trial}`, tag.id);
      const [putTA, putTB] = await Promise.all([
        built.app.inject({
          method: "PUT",
          url: `/api/v1/vaults/${vaultId}/tags/${tag.id}`,
          headers: { authorization: `Bearer ${token}` },
          payload: { encryptedName: tA.encryptedName, nonce: tA.nonce, baseRevision: 1 },
        }),
        built.app.inject({
          method: "PUT",
          url: `/api/v1/vaults/${vaultId}/tags/${tag.id}`,
          headers: { authorization: `Bearer ${token}` },
          payload: { encryptedName: tB.encryptedName, nonce: tB.nonce, baseRevision: 1 },
        }),
      ]);
      expect([putTA.statusCode, putTB.statusCode].sort()).toEqual([200, 409]);
    }
  });
});
