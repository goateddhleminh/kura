import {
  DEFAULT_KDF_PARAMS,
  rewrapVaultKeyForPasswordChange,
  unwrapVaultKey,
  type EncryptedEnvelope,
} from "@vaultkey/core";
import { afterEach, describe, expect, it } from "vitest";
import { createClientIdentity, createTestHarness, extractCookies } from "./helpers.js";

describe("Auth, Session Revocation, Refresh Rotation & Hardening", () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanup) {
      await cleanup();
      cleanup = null;
    }
  });

  it("serves health check, OpenAPI JSON, Helmet headers, and CORS allowlist", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const health = await built.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: "ok", db: "up" });
    expect(health.headers["x-frame-options"]).toBe("DENY");
    expect(health.headers["referrer-policy"]).toBe("no-referrer");
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    expect(health.headers["content-security-policy"]).toContain("default-src 'self'");

    const docs = await built.app.inject({ method: "GET", url: "/api/v1/docs/json" });
    expect(docs.statusCode).toBe(200);
    expect(docs.json().openapi).toMatch(/^3\./);
    expect(docs.json().paths["/api/v1/auth/prelogin"]).toBeDefined();

    const allowedCors = await built.app.inject({
      method: "OPTIONS",
      url: "/api/v1/health",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "GET",
      },
    });
    expect(allowedCors.headers["access-control-allow-origin"]).toBe("http://localhost:5173");

    const tauriCors = await built.app.inject({
      method: "OPTIONS",
      url: "/api/v1/health",
      headers: {
        origin: "http://tauri.localhost",
        "access-control-request-method": "GET",
      },
    });
    expect(tauriCors.headers["access-control-allow-origin"]).toBe("http://tauri.localhost");

    const blockedCors = await built.app.inject({
      method: "GET",
      url: "/api/v1/health",
      headers: { origin: "https://evil.example" },
    });
    expect(blockedCors.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns indistinguishable deterministic KDF params on /prelogin for unknown emails", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const alice = await createClientIdentity("alice.prelogin@example.invalid", "MasterPass#12345");
    await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: alice.registerPayload,
    });

    const realRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: "  ALICE.PRELOGIN@EXAMPLE.INVALID " },
    });
    expect(realRes.statusCode).toBe(200);
    expect(realRes.json()).toEqual({
      kdfAlgorithm: "argon2id",
      kdfMemoryKiB: DEFAULT_KDF_PARAMS.memoryKiB,
      kdfIterations: DEFAULT_KDF_PARAMS.iterations,
      kdfParallelism: 1,
      salt: alice.saltB64,
    });

    const unknown1 = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: "nobody.one@example.invalid" },
    });
    const unknown2 = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: "  NOBODY.ONE@example.invalid " },
    });
    const unknownOther = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: "nobody.two@example.invalid" },
    });

    expect(unknown1.statusCode).toBe(200);
    expect(unknown1.json()).toEqual(unknown2.json());
    expect(Object.keys(unknown1.json()).sort()).toEqual(Object.keys(realRes.json()).sort());
    expect(unknown1.json().salt).not.toBe(unknownOther.json().salt);
  });

  it("enforces login lockout after 5 failures and sends mock email alert on success", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("lockout@example.invalid", "MasterPass#Lockout");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: user.registerPayload,
    });
    expect(reg.statusCode).toBe(201);

    // Duplicate registration rejected
    const dupReg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: user.registerPayload,
    });
    expect(dupReg.statusCode).toBe(409);
    expect(dupReg.json().error.code).toBe("EMAIL_ALREADY_EXISTS");

    // Unknown user login returns 401
    const unknownLogin = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "missing@example.invalid", authKey: "wrong-key" },
    });
    expect(unknownLogin.statusCode).toBe(401);

    // 5 failed attempts lock account
    for (let i = 0; i < 5; i++) {
      const fail = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: user.email, authKey: "wrong-auth-key" },
      });
      expect(fail.statusCode).toBe(401);
      expect(fail.json().error.code).toBe("INVALID_CREDENTIALS");
    }

    // Even valid credentials are blocked while locked
    const lockedAttempt = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: user.email, authKey: user.authKeyB64 },
    });
    expect(lockedAttempt.statusCode).toBe(423);
    expect(lockedAttempt.json().error.code).toBe("ACCOUNT_LOCKED");

    // Clear lock in DB and verify login + email alert
    await prisma.auth.update({
      where: { userId: reg.json().user.id },
      data: { lockedUntil: null, failedLoginAttempts: 0 },
    });

    built.emailAdapter.clearMockOutbox();
    const okLogin = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        email: user.email,
        authKey: user.authKeyB64,
        device: { deviceName: "Firefox Dev", deviceType: "web", platform: "windows" },
      },
    });
    expect(okLogin.statusCode).toBe(200);
    expect(okLogin.json().status).toBe("authenticated");

    const outbox = built.emailAdapter.getMockOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.to).toBe(user.email);
    expect(outbox[0]?.text).toContain("Firefox Dev");
    expect(outbox[0]?.text).not.toContain(user.masterPassword);
    expect(outbox[0]?.text).not.toContain(user.authKeyB64);
  });

  it("rotates refresh tokens, enforces CSRF for web, exempts desktop, and revokes family on reuse", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("refresh@example.invalid", "RefreshPass#2026");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: user.registerPayload,
    });
    expect(reg.statusCode).toBe(201);
    expect(reg.json().refreshToken).toBeUndefined();

    const initialCookies = extractCookies(reg.headers["set-cookie"]);
    expect(initialCookies["vk_refresh"]).toBeTruthy();
    expect(initialCookies["vk_csrf"]).toBeTruthy();

    // Missing CSRF header -> 403
    const noCsrf = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: { vk_refresh: initialCookies["vk_refresh"]! },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.code).toBe("CSRF_INVALID");

    // Valid web rotation
    const rotated = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: {
        vk_refresh: initialCookies["vk_refresh"]!,
        vk_csrf: initialCookies["vk_csrf"]!,
      },
      headers: {
        "x-csrf-token": initialCookies["vk_csrf"]!,
      },
    });
    expect(rotated.statusCode).toBe(200);
    const rotatedCookies = extractCookies(rotated.headers["set-cookie"]);
    expect(rotatedCookies["vk_refresh"]).toBeTruthy();
    expect(rotatedCookies["vk_refresh"]).not.toBe(initialCookies["vk_refresh"]);

    // Reusing initial refresh token -> TOKEN_REUSE_DETECTED + revokes entire family & session
    const reuse = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: {
        vk_refresh: initialCookies["vk_refresh"]!,
        vk_csrf: rotatedCookies["vk_csrf"]!,
      },
      headers: {
        "x-csrf-token": rotatedCookies["vk_csrf"]!,
      },
    });
    expect(reuse.statusCode).toBe(401);
    expect(reuse.json().error.code).toBe("TOKEN_REUSE_DETECTED");

    // Previously issued access token is IMMEDIATELY invalidated because session was revoked
    const afterReuseAccess = await built.app.inject({
      method: "GET",
      url: "/api/v1/sessions",
      headers: { authorization: `Bearer ${rotated.json().accessToken}` },
    });
    expect(afterReuseAccess.statusCode).toBe(401);
    expect(afterReuseAccess.json().error.code).toBe("SESSION_REVOKED");

    // Desktop client receives refreshToken in JSON and refreshes without cookies/CSRF
    const desktopLogin = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: {
        email: user.email,
        authKey: user.authKeyB64,
        device: { deviceName: "Windows Desktop", deviceType: "desktop", platform: "windows" },
      },
    });
    expect(desktopLogin.statusCode).toBe(200);
    expect(desktopLogin.json().refreshToken).toBeTruthy();
    expect(desktopLogin.headers["set-cookie"]).toBeUndefined();

    const desktopRefresh = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { refreshToken: desktopLogin.json().refreshToken },
    });
    expect(desktopRefresh.statusCode).toBe(200);
    expect(desktopRefresh.json().refreshToken).toBeTruthy();
    expect(desktopRefresh.json().refreshToken).not.toBe(desktopLogin.json().refreshToken);
  });

  it("immediately revokes sessions on logout, DELETE /sessions/:id, change-password, and hard-deletes account", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("sessions@example.invalid", "OldMaster#2026");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: user.registerPayload,
    });
    const session1Token = reg.json().accessToken as string;
    const session1Cookies = extractCookies(reg.headers["set-cookie"]);

    // Second & third sessions
    const login2 = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: {
        email: user.email,
        authKey: user.authKeyB64,
        device: { deviceName: "Laptop 2", deviceType: "desktop", platform: "windows" },
      },
    });
    const session2Token = login2.json().accessToken as string;
    const session2Id = login2.json().session.id as string;

    const login3 = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: {
        email: user.email,
        authKey: user.authKeyB64,
        device: { deviceName: "Laptop 3", deviceType: "desktop", platform: "windows" },
      },
    });
    const session3Token = login3.json().accessToken as string;

    // List active sessions from session 1
    const listRes = await built.app.inject({
      method: "GET",
      url: "/api/v1/sessions",
      headers: { authorization: `Bearer ${session1Token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().sessions).toHaveLength(3);

    // Revoke session 2 -> session 2 JWT immediately fails
    const revoke2 = await built.app.inject({
      method: "DELETE",
      url: `/api/v1/sessions/${session2Id}`,
      headers: { authorization: `Bearer ${session1Token}` },
    });
    expect(revoke2.statusCode).toBe(200);

    const check2 = await built.app.inject({
      method: "GET",
      url: "/api/v1/vaults",
      headers: { authorization: `Bearer ${session2Token}` },
    });
    expect(check2.statusCode).toBe(401);
    expect(check2.json().error.code).toBe("SESSION_REVOKED");

    // Change master password from session 1 -> revokes session 3 immediately
    const rewrap = await rewrapVaultKeyForPasswordChange({
      currentMasterPassword: user.masterPassword,
      currentSalt: user.salt,
      currentKdfParams: DEFAULT_KDF_PARAMS,
      currentWrappedVaultKey: JSON.parse(user.registerPayload.wrappedVaultKey) as EncryptedEnvelope,
      newMasterPassword: "NewMasterPassword#2026!",
    });

    const changeRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/change-password",
      headers: { authorization: `Bearer ${session1Token}` },
      payload: {
        oldAuthKey: rewrap.oldAuthKeyB64,
        newAuthKey: rewrap.newAuthKeyB64,
        newKdfParams: rewrap.newKdfParams,
        newSalt: rewrap.newSaltB64,
        newWrappedVaultKey: JSON.stringify(rewrap.newWrappedVaultKey),
      },
    });
    expect(changeRes.statusCode).toBe(200);
    expect(changeRes.json().keyVersion).toBe(2);

    // Session 3 immediately revoked
    const check3 = await built.app.inject({
      method: "GET",
      url: "/api/v1/vaults",
      headers: { authorization: `Bearer ${session3Token}` },
    });
    expect(check3.statusCode).toBe(401);
    expect(check3.json().error.code).toBe("SESSION_REVOKED");

    // Logout session 1 (requires CSRF on web)
    const logoutBadCsrf = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { authorization: `Bearer ${session1Token}` },
    });
    expect(logoutBadCsrf.statusCode).toBe(403);

    const logoutOk = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        authorization: `Bearer ${session1Token}`,
        "x-csrf-token": session1Cookies["vk_csrf"]!,
      },
      cookies: {
        vk_csrf: session1Cookies["vk_csrf"]!,
        vk_refresh: session1Cookies["vk_refresh"]!,
      },
    });
    expect(logoutOk.statusCode).toBe(200);

    const afterLogout = await built.app.inject({
      method: "GET",
      url: "/api/v1/vaults",
      headers: { authorization: `Bearer ${session1Token}` },
    });
    expect(afterLogout.statusCode).toBe(401);

    // Login with NEW password & verify VaultKey still unwraps identically
    const newLogin = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { email: user.email, authKey: rewrap.newAuthKeyB64 },
    });
    expect(newLogin.statusCode).toBe(200);
    const newAccess = newLogin.json().accessToken as string;

    // Hard delete account
    const delRes = await built.app.inject({
      method: "DELETE",
      url: "/api/v1/auth/account",
      headers: { authorization: `Bearer ${newAccess}` },
      payload: { authKey: rewrap.newAuthKeyB64 },
    });
    expect(delRes.statusCode).toBe(200);

    // Zero rows left in users, vaults, sessions, keys
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.userKey.count()).toBe(0);
    expect(await prisma.vault.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);

    // Also verify unwrapVaultKey sanity on rewrap result
    const unwrapped = await unwrapVaultKey(
      rewrap.newWrappedVaultKey,
      (
        await import("@vaultkey/core").then((m) =>
          m.deriveMasterAndAuthKeys("NewMasterPassword#2026!", rewrap.newSalt),
        )
      ).masterKey,
    );
    expect(Buffer.from(unwrapped)).toEqual(Buffer.from(user.vaultKey));
  });

  it("enforces Zod validation envelopes and strict auth rate limiting", async () => {
    const { built, prisma } = await createTestHarness({ authRateLimitMax: 3 });
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const badReq = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: "not-an-email" },
    });
    expect(badReq.statusCode).toBe(400);
    expect(badReq.json().error.code).toBe("VALIDATION_ERROR");
    expect(badReq.json().error.requestId).toBeTruthy();

    for (let i = 0; i < 2; i++) {
      const ok = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/prelogin",
        payload: { email: "valid@example.invalid" },
      });
      expect(ok.statusCode).toBe(200);
    }

    // 4th request to /auth/* hits rate limit 429
    const limited = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: "valid@example.invalid" },
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe("RATE_LIMITED");
  });
});
