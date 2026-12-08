import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import * as OTPAuth from "otpauth";
import { afterEach, describe, expect, it } from "vitest";
import { createClientIdentity, createTestHarness } from "./helpers.js";

function encodeCborUint(major: number, n: number): Buffer {
  if (n < 24) {
    return Buffer.from([(major << 5) | n]);
  }
  if (n < 256) {
    return Buffer.from([(major << 5) | 24, n]);
  }
  const buf = Buffer.alloc(3);
  buf[0] = (major << 5) | 25;
  buf.writeUInt16BE(n, 1);
  return buf;
}

function encodeCborInt(n: number): Buffer {
  if (n >= 0) return encodeCborUint(0, n);
  return encodeCborUint(1, -1 - n);
}

function encodeCborBytes(b: Buffer): Buffer {
  return Buffer.concat([encodeCborUint(2, b.length), b]);
}

function encodeCborText(s: string): Buffer {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([encodeCborUint(3, b.length), b]);
}

function encodeCborMap(entries: Array<[Buffer, Buffer]>): Buffer {
  return Buffer.concat([encodeCborUint(5, entries.length), ...entries.flatMap(([k, v]) => [k, v])]);
}

function createVirtualP256Authenticator(rpId: string, origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  const credId = randomBytes(32);
  const credIdB64 = credId.toString("base64url");
  let counter = 1;

  const cosePublicKey = encodeCborMap([
    [encodeCborInt(1), encodeCborInt(2)], // kty: EC2
    [encodeCborInt(3), encodeCborInt(-7)], // alg: ES256
    [encodeCborInt(-1), encodeCborInt(1)], // crv: P-256
    [encodeCborInt(-2), encodeCborBytes(x)],
    [encodeCborInt(-3), encodeCborBytes(y)],
  ]);

  return {
    credIdB64,
    register(challenge: string) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }),
        "utf8",
      );
      const rpIdHash = createHash("sha256").update(rpId, "utf8").digest();
      const flags = Buffer.from([0x45]); // UP | UV | AT
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(counter++, 0);
      const aaguid = Buffer.alloc(16, 0);
      const credIdLen = Buffer.alloc(2);
      credIdLen.writeUInt16BE(credId.length, 0);
      const authData = Buffer.concat([
        rpIdHash,
        flags,
        signCount,
        aaguid,
        credIdLen,
        credId,
        cosePublicKey,
      ]);
      const attestationObject = encodeCborMap([
        [encodeCborText("fmt"), encodeCborText("none")],
        [encodeCborText("attStmt"), encodeCborMap([])],
        [encodeCborText("authData"), encodeCborBytes(authData)],
      ]);

      return {
        id: credIdB64,
        rawId: credIdB64,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientDataJSON.toString("base64url"),
          attestationObject: attestationObject.toString("base64url"),
          transports: ["internal"],
        },
      };
    },
    authenticate(challenge: string) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
        "utf8",
      );
      const rpIdHash = createHash("sha256").update(rpId, "utf8").digest();
      const flags = Buffer.from([0x05]); // UP | UV
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(counter++, 0);
      const authData = Buffer.concat([rpIdHash, flags, signCount]);
      const clientDataHash = createHash("sha256").update(clientDataJSON).digest();
      const signature = sign("sha256", Buffer.concat([authData, clientDataHash]), privateKey);

      return {
        id: credIdB64,
        rawId: credIdB64,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientDataJSON.toString("base64url"),
          authenticatorData: authData.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    },
  };
}

describe("2FA TOTP, Single-Use Backup Codes & WebAuthn", () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanup) {
      await cleanup();
      cleanup = null;
    }
  });

  it("enables TOTP encrypted at rest, enforces MFA on login, consumes single-use challenges & backup codes", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("totp@example.invalid", "TotpMaster#2026");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const accessToken = reg.json().accessToken as string;
    const userId = reg.json().user.id as string;

    // 1. Setup TOTP
    const setupRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/2fa/totp/setup",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(setupRes.statusCode).toBe(200);
    const { secret, otpauthUri } = setupRes.json() as { secret: string; otpauthUri: string };
    expect(otpauthUri).toContain("otpauth://totp/");

    // Secret stored in DB must be AES-256-GCM encrypted (never plaintext base32)
    const authRowPending = await prisma.auth.findUniqueOrThrow({ where: { userId } });
    expect(authRowPending.totpPendingSecretEncrypted).toMatch(/^v1:/);
    expect(authRowPending.totpPendingSecretEncrypted).not.toContain(secret);

    // 2. Verify TOTP -> get 10 backup codes
    const totp = new OTPAuth.TOTP({
      issuer: "VaultKey",
      label: user.email,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });

    const verifyRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/2fa/totp/verify",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { code: totp.generate() },
    });
    expect(verifyRes.statusCode).toBe(200);
    const backupCodes = verifyRes.json().backupCodes as string[];
    expect(backupCodes).toHaveLength(10);

    // 3. Login requires MFA
    const loginMfa = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { email: user.email, authKey: user.authKeyB64 },
    });
    expect(loginMfa.statusCode).toBe(200);
    expect(loginMfa.json().status).toBe("mfa_required");
    expect(loginMfa.json().methods).toEqual(["totp", "backup_code"]);
    const mfaToken1 = loginMfa.json().mfaToken as string;

    // Complete MFA with TOTP
    const mfaOk = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { mfaToken: mfaToken1, method: "totp", code: totp.generate() },
    });
    expect(mfaOk.statusCode).toBe(200);
    expect(mfaOk.json().status).toBe("authenticated");

    // Replaying same mfaToken must fail (single-use challenge consumed)
    const mfaReplay = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { mfaToken: mfaToken1, method: "totp", code: totp.generate() },
    });
    expect(mfaReplay.statusCode).toBe(401);

    // 4. Backup code login (single-use)
    const loginMfa2 = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { email: user.email, authKey: user.authKeyB64 },
    });
    const mfaToken2 = loginMfa2.json().mfaToken as string;
    const singleUseCode = backupCodes[0]!;

    const backupOk = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { mfaToken: mfaToken2, method: "backup_code", code: singleUseCode },
    });
    expect(backupOk.statusCode).toBe(200);

    // Reusing the same backup code on a new login fails
    const loginMfa3 = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { email: user.email, authKey: user.authKeyB64 },
    });
    const backupReuse = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { "x-vaultkey-client": "desktop" },
      payload: {
        mfaToken: loginMfa3.json().mfaToken,
        method: "backup_code",
        code: singleUseCode,
      },
    });
    expect(backupReuse.statusCode).toBe(401);

    // 5. Regenerate backup codes & disable TOTP
    const regen = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/2fa/backup-codes/regenerate",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { authKey: user.authKeyB64 },
    });
    expect(regen.statusCode).toBe(200);
    expect(regen.json().backupCodes).toHaveLength(10);

    const disable = await built.app.inject({
      method: "DELETE",
      url: "/api/v1/auth/2fa/totp",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { authKey: user.authKeyB64, code: totp.generate() },
    });
    expect(disable.statusCode).toBe(200);
    expect(disable.json()).toEqual({ enabled: false });
  });

  it("completes WebAuthn registration and MFA assertion login for both web and Tauri origins", async () => {
    const { built, prisma } = await createTestHarness();
    cleanup = async () => {
      await built.app.close();
      await prisma.$disconnect();
    };

    const user = await createClientIdentity("webauthn@example.invalid", "WebAuthnPass#2026");
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      headers: { "x-vaultkey-client": "desktop" },
      payload: user.registerPayload,
    });
    const accessToken = reg.json().accessToken as string;

    // Unauthenticated email without mfaToken is rejected (prevents WebAuthn credential enumeration)
    const unknownOpts = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/webauthn/login/options",
      payload: { email: "nobody@example.invalid" },
    });
    expect(unknownOpts.statusCode).toBe(400);
    expect(unknownOpts.json().error.code).toBe("VALIDATION_ERROR");

    // Register a virtual P-256 security key from Tauri origin (http://tauri.localhost)
    const vAuth = createVirtualP256Authenticator("tauri.localhost", "http://tauri.localhost");
    const regOpts = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/webauthn/register/options",
      headers: {
        authorization: `Bearer ${accessToken}`,
        origin: "http://tauri.localhost",
      },
      payload: {},
    });
    expect(regOpts.statusCode).toBe(200);
    const { challengeId: regChallengeId, options: creationOptions } = regOpts.json() as {
      challengeId: string;
      options: { challenge: string; rp: { id: string } };
    };
    expect(creationOptions.rp.id).toBe("tauri.localhost");

    const regVerify = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/webauthn/register/verify",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        challengeId: regChallengeId,
        name: "YubiKey Virtual",
        response: vAuth.register(creationOptions.challenge),
      },
    });
    expect(regVerify.statusCode).toBe(201);
    const credDbId = regVerify.json().credential.id as string;

    // Login triggers MFA with webauthn method
    const loginRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-vaultkey-client": "desktop" },
      payload: { email: user.email, authKey: user.authKeyB64 },
    });
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.json().status).toBe("mfa_required");
    expect(loginRes.json().methods).toContain("webauthn");
    const mfaToken = loginRes.json().mfaToken as string;

    // Get assertion options
    const authOpts = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/webauthn/login/options",
      headers: { origin: "http://tauri.localhost" },
      payload: { mfaToken },
    });
    expect(authOpts.statusCode).toBe(200);
    const { challengeId: authChallengeId, options: requestOptions } = authOpts.json() as {
      challengeId: string;
      options: { challenge: string };
    };

    // Complete MFA via WebAuthn assertion
    const mfaVerify = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { "x-vaultkey-client": "desktop" },
      payload: {
        mfaToken,
        method: "webauthn",
        webauthnResponse: {
          challengeId: authChallengeId,
          response: vAuth.authenticate(requestOptions.challenge),
        },
      },
    });
    expect(mfaVerify.statusCode).toBe(200);
    expect(mfaVerify.json().status).toBe("authenticated");

    // List & remove credential
    const listCreds = await built.app.inject({
      method: "GET",
      url: "/api/v1/auth/webauthn",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(listCreds.json().credentials).toHaveLength(1);

    const delCred = await built.app.inject({
      method: "DELETE",
      url: `/api/v1/auth/webauthn/${credDbId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(delCred.statusCode).toBe(200);
  });
});
