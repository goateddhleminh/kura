import { Prisma, type PrismaClient } from "@prisma/client";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  AuthSuccessResponseSchema,
  ChangePasswordRequestSchema,
  DEFAULT_KDF_PARAMS,
  DeleteAccountRequestSchema,
  LoginRequestSchema,
  LoginResponseSchema,
  MfaVerifyRequestSchema,
  PreloginRequestSchema,
  PreloginResponseSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  type AuthSuccessResponse,
  type MfaMethod,
} from "@vaultkey/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { randomUUID } from "node:crypto";
import * as OTPAuth from "otpauth";
import { z } from "zod";
import type { ServerConfig } from "../config.js";
import {
  REFRESH_COOKIE_NAME,
  REFRESH_TTL_SECONDS,
  buildAuthenticateHook,
  clearAuthCookies,
  extractDeviceContext,
  isDesktopClient,
  requireCsrfIfCookieClient,
  setAuthCookies,
} from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import {
  computePreloginFakeSalt,
  consumeMatchingBackupCode,
  decryptAtRest,
  encryptAtRest,
  generateBackupCodes,
  generateOpaqueToken,
  hashAuthKey,
  hashBackupCodes,
  normalizeEmail,
  sha256Base64Url,
  signAccessJwt,
  signMfaJwt,
  verifyAuthKey,
  verifyDummyAuthKey,
  verifyMfaJwt,
} from "../services/crypto.js";
import type { EmailAdapter } from "../services/email.js";

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function resolveRpIdForRequest(request: FastifyRequest, config: ServerConfig): string {
  const originHeader = request.headers.origin;
  if (typeof originHeader === "string") {
    try {
      const url = new URL(originHeader);
      if (config.webauthnRpIds.includes(url.hostname)) {
        return url.hostname;
      }
    } catch {
      // Fall back to configured RP ID
    }
  }
  return config.webauthnRpIds[0] ?? "localhost";
}

function buildKeysDto(keys: {
  kdfAlgorithm: string;
  kdfMemoryKib: number;
  kdfIterations: number;
  kdfParallelism: number;
  salt: string;
  wrappedVaultKey: string;
  wrappedVaultKeyByRecovery: string | null;
  publicKey: string;
  wrappedPrivateKey: string;
  keyVersion: number;
}) {
  return {
    kdfAlgorithm: "argon2id" as const,
    kdfMemoryKiB: keys.kdfMemoryKib,
    kdfIterations: keys.kdfIterations,
    kdfParallelism: 1 as const,
    salt: keys.salt,
    wrappedVaultKey: keys.wrappedVaultKey,
    wrappedVaultKeyByRecovery: keys.wrappedVaultKeyByRecovery,
    publicKey: keys.publicKey,
    wrappedPrivateKey: keys.wrappedPrivateKey,
    keyVersion: keys.keyVersion,
  };
}

async function issueSessionTokens(params: {
  prisma: PrismaClient;
  config: ServerConfig;
  request: FastifyRequest;
  reply: FastifyReply;
  userId: string;
  email: string;
  locale: string;
  personalVaultId: string;
  keys: {
    kdfAlgorithm: string;
    kdfMemoryKib: number;
    kdfIterations: number;
    kdfParallelism: number;
    salt: string;
    wrappedVaultKey: string;
    wrappedVaultKeyByRecovery: string | null;
    publicKey: string;
    wrappedPrivateKey: string;
    keyVersion: number;
  };
  deviceCtx: {
    deviceName: string;
    deviceType: string;
    platform: string;
    userAgent: string | null;
    ipHash: string | null;
  };
  auditEventType: string;
}): Promise<AuthSuccessResponse> {
  const { prisma, config, request, reply } = params;
  const rawRefresh = generateOpaqueToken(32);
  const refreshHash = sha256Base64Url(rawRefresh);
  const familyId = randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000);

  const session = await prisma.$transaction(async (tx) => {
    const createdSession = await tx.session.create({
      data: {
        userId: params.userId,
        deviceName: params.deviceCtx.deviceName,
        deviceType: params.deviceCtx.deviceType,
        platform: params.deviceCtx.platform,
        userAgent: params.deviceCtx.userAgent,
        ipHash: params.deviceCtx.ipHash,
      },
    });

    await tx.refreshToken.create({
      data: {
        sessionId: createdSession.id,
        userId: params.userId,
        familyId,
        tokenHash: refreshHash,
        expiresAt,
      },
    });

    await tx.auditEvent.create({
      data: {
        userId: params.userId,
        sessionId: createdSession.id,
        eventType: params.auditEventType,
        ipHash: params.deviceCtx.ipHash,
        userAgent: params.deviceCtx.userAgent,
        metadata: { deviceType: params.deviceCtx.deviceType, platform: params.deviceCtx.platform },
      },
    });

    return createdSession;
  });

  const accessToken = await signAccessJwt({
    userId: params.userId,
    sessionId: session.id,
    jti: randomUUID(),
    secret: config.jwtAccessSecret,
  });

  const desktop = isDesktopClient(request);
  if (!desktop) {
    setAuthCookies(reply, config, rawRefresh);
  }

  return {
    status: "authenticated",
    user: {
      id: params.userId,
      email: params.email,
      locale: params.locale,
    },
    personalVaultId: params.personalVaultId,
    keys: buildKeysDto(params.keys),
    session: {
      id: session.id,
      deviceName: session.deviceName,
      deviceType: session.deviceType === "desktop" ? "desktop" : "web",
      platform: session.platform,
      lastActiveAt: session.lastActiveAt.toISOString(),
      createdAt: session.createdAt.toISOString(),
      current: true,
    },
    accessToken,
    ...(desktop ? { refreshToken: rawRefresh } : {}),
  };
}

export function registerAuthRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  config: ServerConfig,
  deps: { email: EmailAdapter },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const authenticate = buildAuthenticateHook(prisma, config);
  const authRateLimit = {
    rateLimit: {
      max: config.authRateLimitMax,
      timeWindow: "1 minute",
    },
  };

  r.post(
    "/api/v1/auth/prelogin",
    {
      config: authRateLimit,
      schema: {
        tags: ["Auth"],
        summary:
          "Retrieve Argon2id KDF parameters and salt (deterministic fake response for unknown emails)",
        body: PreloginRequestSchema,
        response: {
          200: PreloginResponseSchema,
        },
      },
    },
    async (request) => {
      const normalized = normalizeEmail(request.body.email);
      const user = await prisma.user.findUnique({
        where: { email: normalized },
        include: { keys: true },
      });

      if (!user || !user.keys) {
        return {
          kdfAlgorithm: "argon2id" as const,
          kdfMemoryKiB: DEFAULT_KDF_PARAMS.memoryKiB,
          kdfIterations: DEFAULT_KDF_PARAMS.iterations,
          kdfParallelism: 1 as const,
          salt: computePreloginFakeSalt(config.serverPreloginSecret, normalized),
        };
      }

      return {
        kdfAlgorithm: "argon2id" as const,
        kdfMemoryKiB: user.keys.kdfMemoryKib,
        kdfIterations: user.keys.kdfIterations,
        kdfParallelism: 1 as const,
        salt: user.keys.salt,
      };
    },
  );

  r.post(
    "/api/v1/auth/register",
    {
      config: authRateLimit,
      schema: {
        tags: ["Auth"],
        summary: "Register a new zero-knowledge user account and personal vault",
        body: RegisterRequestSchema,
        response: {
          201: AuthSuccessResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const email = normalizeEmail(request.body.email);
      const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (existing) {
        throw new AppError(
          409,
          "EMAIL_ALREADY_EXISTS",
          "An account with this email already exists.",
        );
      }

      const authKeyHash = await hashAuthKey(request.body.authKey);
      const deviceCtx = extractDeviceContext(request, config, request.body.device);
      const rawRefresh = generateOpaqueToken(32);
      const refreshHash = sha256Base64Url(rawRefresh);
      const familyId = randomUUID();
      const expiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000);

      let created;
      try {
        created = await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              email,
              locale: request.body.locale,
            },
          });

          const keys = await tx.userKey.create({
            data: {
              userId: user.id,
              kdfAlgorithm: request.body.kdfParams.algorithm,
              kdfMemoryKib: request.body.kdfParams.memoryKiB,
              kdfIterations: request.body.kdfParams.iterations,
              kdfParallelism: request.body.kdfParams.parallelism,
              salt: request.body.salt,
              wrappedVaultKey: request.body.wrappedVaultKey,
              wrappedVaultKeyByRecovery: request.body.wrappedVaultKeyByRecovery ?? null,
              publicKey: request.body.publicKey,
              wrappedPrivateKey: request.body.wrappedPrivateKey,
              keyVersion: 1,
            },
          });

          await tx.auth.create({
            data: {
              userId: user.id,
              authKeyHash,
            },
          });

          const vault = await tx.vault.create({
            data: {
              id: request.body.personalVault.id,
              ownerId: user.id,
              type: "personal",
              encryptedName: request.body.personalVault.encryptedName,
              nonce: request.body.personalVault.nonce,
            },
          });

          await tx.vaultMember.create({
            data: {
              vaultId: vault.id,
              userId: user.id,
              role: "owner",
              wrappedVaultKey: null,
            },
          });

          const session = await tx.session.create({
            data: {
              userId: user.id,
              deviceName: deviceCtx.deviceName,
              deviceType: deviceCtx.deviceType,
              platform: deviceCtx.platform,
              userAgent: deviceCtx.userAgent,
              ipHash: deviceCtx.ipHash,
            },
          });

          await tx.refreshToken.create({
            data: {
              sessionId: session.id,
              userId: user.id,
              familyId,
              tokenHash: refreshHash,
              expiresAt,
            },
          });

          await tx.auditEvent.create({
            data: {
              userId: user.id,
              sessionId: session.id,
              vaultId: vault.id,
              eventType: "USER_REGISTERED",
              ipHash: deviceCtx.ipHash,
              userAgent: deviceCtx.userAgent,
            },
          });

          return { user, keys, vault, session };
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          const target = Array.isArray(err.meta?.["target"])
            ? err.meta["target"].map(String)
            : [String(err.meta?.["target"] ?? "")];
          if (target.some((t) => t.includes("email"))) {
            throw new AppError(
              409,
              "EMAIL_ALREADY_EXISTS",
              "An account with this email already exists.",
            );
          }
          throw new AppError(409, "ID_CONFLICT", "A resource with this identifier already exists.");
        }
        throw err;
      }

      const accessToken = await signAccessJwt({
        userId: created.user.id,
        sessionId: created.session.id,
        jti: randomUUID(),
        secret: config.jwtAccessSecret,
      });

      const desktop = isDesktopClient(request);
      if (!desktop) {
        setAuthCookies(reply, config, rawRefresh);
      }

      return reply.status(201).send({
        status: "authenticated" as const,
        user: {
          id: created.user.id,
          email: created.user.email,
          locale: created.user.locale,
        },
        personalVaultId: created.vault.id,
        keys: buildKeysDto(created.keys),
        session: {
          id: created.session.id,
          deviceName: created.session.deviceName,
          deviceType:
            created.session.deviceType === "desktop" ? ("desktop" as const) : ("web" as const),
          platform: created.session.platform,
          lastActiveAt: created.session.lastActiveAt.toISOString(),
          createdAt: created.session.createdAt.toISOString(),
          current: true,
        },
        accessToken,
        ...(desktop ? { refreshToken: rawRefresh } : {}),
      });
    },
  );

  r.post(
    "/api/v1/auth/login",
    {
      config: authRateLimit,
      schema: {
        tags: ["Auth"],
        summary: "Authenticate with email + derived authKey (supports MFA & lockout)",
        body: LoginRequestSchema,
        response: {
          200: LoginResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const email = normalizeEmail(request.body.email);
      const user = await prisma.user.findUnique({
        where: { email },
        include: {
          auth: true,
          keys: true,
          ownedVaults: { where: { type: "personal" }, take: 1 },
          webauthnCredentials: { select: { id: true } },
        },
      });

      if (!user || !user.auth || !user.keys || !user.ownedVaults[0]) {
        await verifyDummyAuthKey(request.body.authKey);
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or master password.");
      }

      const now = new Date();
      if (user.auth.lockedUntil && user.auth.lockedUntil > now) {
        await verifyDummyAuthKey(request.body.authKey);
        throw new AppError(
          423,
          "ACCOUNT_LOCKED",
          "Account temporarily locked due to failed attempts.",
          {
            lockedUntil: user.auth.lockedUntil.toISOString(),
          },
        );
      }

      const valid = await verifyAuthKey(user.auth.authKeyHash, request.body.authKey);
      if (!valid) {
        await prisma.$transaction(async (tx) => {
          const updatedAuth = await tx.auth.update({
            where: { userId: user.id },
            data: {
              failedLoginAttempts: { increment: 1 },
            },
          });
          const shouldLock = updatedAuth.failedLoginAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
          if (shouldLock) {
            const lockedUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
            await tx.auth.updateMany({
              where: {
                userId: user.id,
                OR: [{ lockedUntil: null }, { lockedUntil: { lt: lockedUntil } }],
              },
              data: { lockedUntil },
            });
          }
          await tx.auditEvent.create({
            data: {
              userId: user.id,
              eventType: shouldLock ? "ACCOUNT_LOCKED" : "LOGIN_FAILED",
              ipHash: extractDeviceContext(request, config, request.body.device).ipHash,
              metadata: { failedLoginAttempts: updatedAuth.failedLoginAttempts },
            },
          });
        });

        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or master password.");
      }

      const cleared = await prisma.auth.updateMany({
        where: {
          userId: user.id,
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
        },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: now,
        },
      });
      if (cleared.count !== 1) {
        const latestAuth = await prisma.auth.findUnique({ where: { userId: user.id } });
        throw new AppError(
          423,
          "ACCOUNT_LOCKED",
          "Account temporarily locked due to failed attempts.",
          {
            lockedUntil: latestAuth?.lockedUntil?.toISOString(),
          },
        );
      }

      const deviceCtx = extractDeviceContext(request, config, request.body.device);
      const methods: MfaMethod[] = [];
      if (user.auth.totpEnabled) {
        methods.push("totp", "backup_code");
      }
      if (user.webauthnCredentials.length > 0) {
        methods.push("webauthn");
      }

      if (methods.length > 0) {
        const challenge = await prisma.authChallenge.create({
          data: {
            userId: user.id,
            type: "mfa",
            challenge: JSON.stringify({ deviceCtx }),
            expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
          },
        });
        const mfaToken = await signMfaJwt({
          userId: user.id,
          challengeId: challenge.id,
          secret: config.jwtAccessSecret,
        });

        return {
          status: "mfa_required" as const,
          mfaToken,
          methods,
        };
      }

      const result = await issueSessionTokens({
        prisma,
        config,
        request,
        reply,
        userId: user.id,
        email: user.email,
        locale: user.locale,
        personalVaultId: user.ownedVaults[0].id,
        keys: user.keys,
        deviceCtx,
        auditEventType: "LOGIN_SUCCESS",
      });

      await deps.email
        .sendLoginAlert({
          to: user.email,
          deviceName: deviceCtx.deviceName,
          deviceType: deviceCtx.deviceType,
          platform: deviceCtx.platform,
          timestamp: now,
        })
        .catch((err) => {
          request.log.warn({ err }, "Failed to send login alert email");
        });

      return result;
    },
  );

  r.post(
    "/api/v1/auth/mfa/verify",
    {
      config: authRateLimit,
      schema: {
        tags: ["Auth"],
        summary: "Verify TOTP, backup code, or WebAuthn challenge to complete login",
        body: MfaVerifyRequestSchema,
        response: {
          200: AuthSuccessResponseSchema,
        },
      },
    },
    async (request, reply) => {
      let claims;
      try {
        claims = await verifyMfaJwt(request.body.mfaToken, config.jwtAccessSecret);
      } catch {
        throw new AppError(401, "INVALID_MFA_TOKEN", "MFA token is invalid or expired.");
      }

      const user = await prisma.user.findUnique({
        where: { id: claims.sub },
        include: {
          auth: true,
          keys: true,
          ownedVaults: { where: { type: "personal" }, take: 1 },
        },
      });
      if (!user || !user.auth || !user.keys || !user.ownedVaults[0]) {
        throw new AppError(401, "INVALID_MFA_TOKEN", "Account not found.");
      }

      const now = new Date();
      const challengeRecord = await prisma.authChallenge.findUnique({
        where: { id: claims.jti },
      });
      if (
        !challengeRecord ||
        challengeRecord.userId !== user.id ||
        challengeRecord.type !== "mfa" ||
        challengeRecord.consumedAt !== null ||
        challengeRecord.expiresAt <= now
      ) {
        throw new AppError(
          401,
          "MFA_CHALLENGE_EXPIRED",
          "MFA challenge is expired or already used.",
        );
      }

      let deviceCtx = extractDeviceContext(request, config);
      try {
        const parsed = JSON.parse(challengeRecord.challenge) as {
          deviceCtx?: typeof deviceCtx;
        };
        if (parsed.deviceCtx) {
          deviceCtx = parsed.deviceCtx;
        }
      } catch {
        // Fallback to request device context
      }

      if (request.body.method === "totp") {
        if (!user.auth.totpEnabled || !user.auth.totpSecretEncrypted || !request.body.code) {
          throw new AppError(401, "INVALID_MFA_CODE", "Invalid TOTP verification code.");
        }
        const secretBase32 = decryptAtRest(user.auth.totpSecretEncrypted, config.appEncryptionKey);
        const totp = new OTPAuth.TOTP({
          issuer: "VaultKey",
          label: user.email,
          algorithm: "SHA1",
          digits: 6,
          period: 30,
          secret: OTPAuth.Secret.fromBase32(secretBase32),
        });
        const delta = totp.validate({ token: request.body.code.trim(), window: 1 });
        if (delta === null) {
          throw new AppError(401, "INVALID_MFA_CODE", "Invalid TOTP verification code.");
        }

        const consumed = await prisma.authChallenge.updateMany({
          where: {
            id: challengeRecord.id,
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) {
          throw new AppError(401, "MFA_CHALLENGE_EXPIRED", "MFA challenge already consumed.");
        }
      } else if (request.body.method === "backup_code") {
        if (!user.auth.totpEnabled || !request.body.code) {
          throw new AppError(401, "INVALID_BACKUP_CODE", "Invalid backup code.");
        }
        const match = await consumeMatchingBackupCode(
          user.auth.backupCodesHashes,
          request.body.code,
        );
        if (!match.matched) {
          throw new AppError(401, "INVALID_BACKUP_CODE", "Invalid backup code.");
        }

        await prisma.$transaction(async (tx) => {
          const consumed = await tx.authChallenge.updateMany({
            where: {
              id: challengeRecord.id,
              consumedAt: null,
              expiresAt: { gt: now },
            },
            data: { consumedAt: now },
          });
          if (consumed.count !== 1) {
            throw new AppError(401, "MFA_CHALLENGE_EXPIRED", "MFA challenge already consumed.");
          }
          await tx.auth.update({
            where: { userId: user.id },
            data: { backupCodesHashes: match.remainingHashes },
          });
        });
      } else if (request.body.method === "webauthn") {
        const webauthnPayload = request.body.webauthnResponse as
          | { challengeId?: string; response?: AuthenticationResponseJSON }
          | AuthenticationResponseJSON
          | undefined;

        const assertion: AuthenticationResponseJSON | undefined =
          webauthnPayload && "response" in webauthnPayload && "challengeId" in webauthnPayload
            ? webauthnPayload.response
            : (webauthnPayload as AuthenticationResponseJSON | undefined);

        if (!assertion || !assertion.id) {
          throw new AppError(
            400,
            "INVALID_WEBAUTHN_RESPONSE",
            "Missing WebAuthn assertion response.",
          );
        }

        const authChallengeId =
          webauthnPayload && "challengeId" in webauthnPayload
            ? webauthnPayload.challengeId
            : undefined;

        const webauthnChallenge = await prisma.authChallenge.findFirst({
          where: {
            ...(authChallengeId ? { id: authChallengeId } : {}),
            userId: user.id,
            type: "webauthn_auth",
            consumedAt: null,
            expiresAt: { gt: now },
          },
          orderBy: { createdAt: "desc" },
        });
        if (!webauthnChallenge) {
          throw new AppError(
            401,
            "WEBAUTHN_CHALLENGE_EXPIRED",
            "WebAuthn challenge not found or expired.",
          );
        }

        const cred = await prisma.webauthnCredential.findUnique({
          where: { credentialId: assertion.id },
        });
        if (!cred || cred.userId !== user.id) {
          throw new AppError(
            401,
            "UNKNOWN_WEBAUTHN_CREDENTIAL",
            "WebAuthn credential not registered.",
          );
        }

        const parsedChallengeData = JSON.parse(webauthnChallenge.challenge) as {
          challenge: string;
          rpId: string;
        };

        const verification = await verifyAuthenticationResponse({
          response: assertion,
          expectedChallenge: parsedChallengeData.challenge,
          expectedOrigin: config.webauthnOrigins,
          expectedRPID: config.webauthnRpIds,
          credential: {
            id: cred.credentialId,
            publicKey: new Uint8Array(cred.publicKey),
            counter: Number(cred.counter),
            transports: cred.transports as AuthenticatorTransportFuture[],
          },
          requireUserVerification: false,
        }).catch(() => null);

        if (!verification || !verification.verified) {
          throw new AppError(
            401,
            "INVALID_WEBAUTHN_ASSERTION",
            "WebAuthn assertion verification failed.",
          );
        }

        await prisma.$transaction(async (tx) => {
          const consumedMfa = await tx.authChallenge.updateMany({
            where: { id: challengeRecord.id, consumedAt: null, expiresAt: { gt: now } },
            data: { consumedAt: now },
          });
          const consumedWebauthn = await tx.authChallenge.updateMany({
            where: { id: webauthnChallenge.id, consumedAt: null, expiresAt: { gt: now } },
            data: { consumedAt: now },
          });
          if (consumedMfa.count !== 1 || consumedWebauthn.count !== 1) {
            throw new AppError(401, "MFA_CHALLENGE_EXPIRED", "MFA challenge already consumed.");
          }
          await tx.webauthnCredential.update({
            where: { id: cred.id },
            data: {
              counter: BigInt(verification.authenticationInfo.newCounter),
              lastUsedAt: now,
            },
          });
        });
      }

      const result = await issueSessionTokens({
        prisma,
        config,
        request,
        reply,
        userId: user.id,
        email: user.email,
        locale: user.locale,
        personalVaultId: user.ownedVaults[0].id,
        keys: user.keys,
        deviceCtx,
        auditEventType: "MFA_LOGIN_SUCCESS",
      });

      await deps.email
        .sendLoginAlert({
          to: user.email,
          deviceName: deviceCtx.deviceName,
          deviceType: deviceCtx.deviceType,
          platform: deviceCtx.platform,
          timestamp: now,
        })
        .catch((err) => {
          request.log.warn({ err }, "Failed to send MFA login alert email");
        });

      return result;
    },
  );

  r.post(
    "/api/v1/auth/refresh",
    {
      config: authRateLimit,
      preValidation: [
        async (request) => {
          requireCsrfIfCookieClient(request, config);
        },
      ],
      schema: {
        tags: ["Auth"],
        summary:
          "Rotate refresh token and issue a fresh access token (revokes token family on reuse)",
        body: RefreshRequestSchema.nullish(),
        response: {
          200: z.object({
            accessToken: z.string().min(1),
            refreshToken: z.string().min(1).optional(),
            sessionId: z.string().uuid(),
          }),
        },
      },
    },
    async (request, reply) => {
      const desktop = isDesktopClient(request);

      const rawRefresh = desktop
        ? request.body?.refreshToken
        : request.cookies?.[REFRESH_COOKIE_NAME];

      if (!rawRefresh) {
        throw new AppError(401, "MISSING_REFRESH_TOKEN", "Refresh token is required.");
      }

      const tokenHash = sha256Base64Url(rawRefresh);
      const existing = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: { session: true },
      });

      if (!existing) {
        clearAuthCookies(reply, config);
        throw new AppError(401, "INVALID_REFRESH_TOKEN", "Invalid refresh token.");
      }

      const now = new Date();
      if (existing.usedAt !== null || existing.revokedAt !== null) {
        await prisma.$transaction(async (tx) => {
          await tx.refreshToken.updateMany({
            where: { familyId: existing.familyId, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.session.updateMany({
            where: { id: existing.sessionId, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.auditEvent.create({
            data: {
              userId: existing.userId,
              sessionId: existing.sessionId,
              eventType: "TOKEN_REUSE_DETECTED",
              metadata: { familyId: existing.familyId, tokenId: existing.id },
            },
          });
        });
        clearAuthCookies(reply, config);
        throw new AppError(
          401,
          "TOKEN_REUSE_DETECTED",
          "Refresh token reuse detected. Session has been revoked.",
        );
      }

      if (existing.expiresAt <= now) {
        clearAuthCookies(reply, config);
        throw new AppError(401, "REFRESH_TOKEN_EXPIRED", "Refresh token has expired.");
      }

      if (existing.session.revokedAt !== null) {
        clearAuthCookies(reply, config);
        throw new AppError(401, "SESSION_REVOKED", "Session has been revoked.");
      }

      const nextRawRefresh = generateOpaqueToken(32);
      const nextHash = sha256Base64Url(nextRawRefresh);
      const nextTokenId = randomUUID();
      const nextExpiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000);

      const txOutcome = await prisma.$transaction(async (tx) => {
        const claimed = await tx.refreshToken.updateMany({
          where: {
            id: existing.id,
            usedAt: null,
            revokedAt: null,
          },
          data: {
            usedAt: now,
            replacedById: nextTokenId,
          },
        });
        if (claimed.count !== 1) {
          await tx.refreshToken.updateMany({
            where: { familyId: existing.familyId, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.session.updateMany({
            where: { id: existing.sessionId, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.auditEvent.create({
            data: {
              userId: existing.userId,
              sessionId: existing.sessionId,
              eventType: "TOKEN_REUSE_DETECTED",
              metadata: { familyId: existing.familyId, tokenId: existing.id, concurrent: true },
            },
          });
          return { reused: true as const };
        }

        await tx.refreshToken.create({
          data: {
            id: nextTokenId,
            sessionId: existing.sessionId,
            userId: existing.userId,
            familyId: existing.familyId,
            tokenHash: nextHash,
            expiresAt: nextExpiresAt,
          },
        });

        await tx.session.update({
          where: { id: existing.sessionId },
          data: { lastActiveAt: now },
        });
        return { reused: false as const };
      });

      if (txOutcome.reused) {
        clearAuthCookies(reply, config);
        throw new AppError(
          401,
          "TOKEN_REUSE_DETECTED",
          "Refresh token reuse detected. Session has been revoked.",
        );
      }

      const accessToken = await signAccessJwt({
        userId: existing.userId,
        sessionId: existing.sessionId,
        jti: randomUUID(),
        secret: config.jwtAccessSecret,
      });

      if (!desktop) {
        setAuthCookies(reply, config, nextRawRefresh);
      }

      return {
        accessToken,
        ...(desktop ? { refreshToken: nextRawRefresh } : {}),
        sessionId: existing.sessionId,
      };
    },
  );

  r.post(
    "/api/v1/auth/logout",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Revoke current session and refresh tokens",
        response: {
          200: z.object({ ok: z.literal(true) }),
        },
      },
    },
    async (request, reply) => {
      requireCsrfIfCookieClient(request, config);
      const auth = request.auth!;
      const now = new Date();

      await prisma.$transaction(async (tx) => {
        await tx.session.updateMany({
          where: { id: auth.sessionId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.refreshToken.updateMany({
          where: { sessionId: auth.sessionId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.auditEvent.create({
          data: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            eventType: "LOGOUT",
          },
        });
      });

      clearAuthCookies(reply, config);
      return { ok: true as const };
    },
  );

  r.post(
    "/api/v1/auth/change-password",
    {
      config: authRateLimit,
      preHandler: [authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Update authKey hash and re-wrapped VaultKey, revoking all other sessions",
        body: ChangePasswordRequestSchema,
        response: {
          200: z.object({
            ok: z.literal(true),
            keyVersion: z.number().int().min(1),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const authRow = await prisma.auth.findUnique({ where: { userId: auth.userId } });
      if (!authRow) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
      }

      const validOld = await verifyAuthKey(authRow.authKeyHash, request.body.oldAuthKey);
      if (!validOld) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Current master password is incorrect.");
      }

      const newAuthKeyHash = await hashAuthKey(request.body.newAuthKey);
      const now = new Date();

      const updatedKey = await prisma.$transaction(async (tx) => {
        await tx.auth.update({
          where: { userId: auth.userId },
          data: { authKeyHash: newAuthKeyHash },
        });

        const uk = await tx.userKey.update({
          where: { userId: auth.userId },
          data: {
            kdfAlgorithm: request.body.newKdfParams.algorithm,
            kdfMemoryKib: request.body.newKdfParams.memoryKiB,
            kdfIterations: request.body.newKdfParams.iterations,
            kdfParallelism: request.body.newKdfParams.parallelism,
            salt: request.body.newSalt,
            wrappedVaultKey: request.body.newWrappedVaultKey,
            keyVersion: { increment: 1 },
          },
        });

        await tx.session.updateMany({
          where: {
            userId: auth.userId,
            id: { not: auth.sessionId },
            revokedAt: null,
          },
          data: { revokedAt: now },
        });

        await tx.refreshToken.updateMany({
          where: {
            userId: auth.userId,
            sessionId: { not: auth.sessionId },
            revokedAt: null,
          },
          data: { revokedAt: now },
        });

        await tx.auditEvent.create({
          data: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            eventType: "PASSWORD_CHANGED",
            metadata: { keyVersion: uk.keyVersion },
          },
        });

        return uk;
      });

      return { ok: true as const, keyVersion: updatedKey.keyVersion };
    },
  );

  r.delete(
    "/api/v1/auth/account",
    {
      config: authRateLimit,
      preHandler: [authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Hard cascade delete the user account and all encrypted data",
        body: DeleteAccountRequestSchema,
        response: {
          200: z.object({ ok: z.literal(true) }),
        },
      },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const user = await prisma.user.findUnique({
        where: { id: auth.userId },
        include: { auth: true },
      });
      if (!user || !user.auth) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
      }

      const valid = await verifyAuthKey(user.auth.authKeyHash, request.body.authKey);
      if (!valid) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid master password.");
      }

      if (user.auth.totpEnabled) {
        if (!request.body.totpCode || !user.auth.totpSecretEncrypted) {
          throw new AppError(401, "MFA_REQUIRED", "2FA TOTP code is required to delete account.");
        }
        const secretBase32 = decryptAtRest(user.auth.totpSecretEncrypted, config.appEncryptionKey);
        const totp = new OTPAuth.TOTP({
          issuer: "VaultKey",
          label: user.email,
          algorithm: "SHA1",
          digits: 6,
          period: 30,
          secret: OTPAuth.Secret.fromBase32(secretBase32),
        });
        if (totp.validate({ token: request.body.totpCode.trim(), window: 1 }) === null) {
          throw new AppError(401, "INVALID_MFA_CODE", "Invalid TOTP verification code.");
        }
      }

      await prisma.user.delete({ where: { id: user.id } });
      clearAuthCookies(reply, config);
      return { ok: true as const };
    },
  );

  // --- 2FA TOTP & Backup Codes ---

  r.post(
    "/api/v1/auth/2fa/totp/setup",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["2FA"],
        summary: "Generate a pending TOTP secret encrypted at rest",
        response: {
          200: z.object({
            otpauthUri: z.string(),
            secret: z.string(),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const user = await prisma.user.findUnique({ where: { id: auth.userId } });
      if (!user) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
      }

      const secret = new OTPAuth.Secret({ size: 20 });
      const totp = new OTPAuth.TOTP({
        issuer: "VaultKey",
        label: user.email,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret,
      });

      const encryptedPending = encryptAtRest(secret.base32, config.appEncryptionKey);
      await prisma.auth.update({
        where: { userId: auth.userId },
        data: { totpPendingSecretEncrypted: encryptedPending },
      });

      return {
        otpauthUri: totp.toString(),
        secret: secret.base32,
      };
    },
  );

  r.post(
    "/api/v1/auth/2fa/totp/verify",
    {
      config: authRateLimit,
      preHandler: [authenticate],
      schema: {
        tags: ["2FA"],
        summary: "Verify pending TOTP secret, enable 2FA, and issue 10 single-use backup codes",
        body: z.object({
          code: z.string().trim().min(6).max(12),
        }),
        response: {
          200: z.object({
            enabled: z.literal(true),
            backupCodes: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const user = await prisma.user.findUnique({
        where: { id: auth.userId },
        include: { auth: true },
      });
      if (!user || !user.auth || !user.auth.totpPendingSecretEncrypted) {
        throw new AppError(400, "TOTP_SETUP_REQUIRED", "No pending TOTP setup found.");
      }

      const secretBase32 = decryptAtRest(
        user.auth.totpPendingSecretEncrypted,
        config.appEncryptionKey,
      );
      const totp = new OTPAuth.TOTP({
        issuer: "VaultKey",
        label: user.email,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(secretBase32),
      });

      if (totp.validate({ token: request.body.code, window: 1 }) === null) {
        throw new AppError(401, "INVALID_TOTP_CODE", "Invalid TOTP verification code.");
      }

      const backupCodes = generateBackupCodes(10);
      const backupCodesHashes = await hashBackupCodes(backupCodes);

      await prisma.$transaction(async (tx) => {
        await tx.auth.update({
          where: { userId: user.id },
          data: {
            totpEnabled: true,
            totpSecretEncrypted: user.auth!.totpPendingSecretEncrypted,
            totpPendingSecretEncrypted: null,
            backupCodesHashes,
          },
        });
        await tx.auditEvent.create({
          data: {
            userId: user.id,
            sessionId: auth.sessionId,
            eventType: "TOTP_ENABLED",
          },
        });
      });

      return {
        enabled: true as const,
        backupCodes,
      };
    },
  );

  r.delete(
    "/api/v1/auth/2fa/totp",
    {
      config: authRateLimit,
      preHandler: [authenticate],
      schema: {
        tags: ["2FA"],
        summary: "Disable TOTP 2FA after verifying authKey and current TOTP code",
        body: z.object({
          authKey: z.string().min(1),
          code: z.string().trim().min(6).max(12).optional(),
        }),
        response: {
          200: z.object({ enabled: z.literal(false) }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const user = await prisma.user.findUnique({
        where: { id: auth.userId },
        include: { auth: true },
      });
      if (!user || !user.auth) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
      }

      if (!(await verifyAuthKey(user.auth.authKeyHash, request.body.authKey))) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid master password.");
      }

      if (user.auth.totpEnabled && user.auth.totpSecretEncrypted) {
        if (!request.body.code) {
          throw new AppError(401, "INVALID_TOTP_CODE", "Current TOTP code is required.");
        }
        const secretBase32 = decryptAtRest(user.auth.totpSecretEncrypted, config.appEncryptionKey);
        const totp = new OTPAuth.TOTP({
          issuer: "VaultKey",
          label: user.email,
          algorithm: "SHA1",
          digits: 6,
          period: 30,
          secret: OTPAuth.Secret.fromBase32(secretBase32),
        });
        if (totp.validate({ token: request.body.code, window: 1 }) === null) {
          throw new AppError(401, "INVALID_TOTP_CODE", "Invalid TOTP code.");
        }
      }

      await prisma.$transaction(async (tx) => {
        await tx.auth.update({
          where: { userId: user.id },
          data: {
            totpEnabled: false,
            totpSecretEncrypted: null,
            totpPendingSecretEncrypted: null,
            backupCodesHashes: [],
          },
        });
        await tx.auditEvent.create({
          data: {
            userId: user.id,
            sessionId: auth.sessionId,
            eventType: "TOTP_DISABLED",
          },
        });
      });

      return { enabled: false as const };
    },
  );

  r.post(
    "/api/v1/auth/2fa/backup-codes/regenerate",
    {
      config: authRateLimit,
      preHandler: [authenticate],
      schema: {
        tags: ["2FA"],
        summary: "Regenerate 10 single-use 2FA backup codes",
        body: z.object({
          authKey: z.string().min(1),
        }),
        response: {
          200: z.object({
            backupCodes: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const authRow = await prisma.auth.findUnique({ where: { userId: auth.userId } });
      if (!authRow || !authRow.totpEnabled) {
        throw new AppError(
          400,
          "TOTP_NOT_ENABLED",
          "Enable TOTP 2FA before regenerating backup codes.",
        );
      }
      if (!(await verifyAuthKey(authRow.authKeyHash, request.body.authKey))) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid master password.");
      }

      const backupCodes = generateBackupCodes(10);
      const backupCodesHashes = await hashBackupCodes(backupCodes);

      await prisma.$transaction(async (tx) => {
        await tx.auth.update({
          where: { userId: auth.userId },
          data: { backupCodesHashes },
        });
        await tx.auditEvent.create({
          data: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            eventType: "BACKUP_CODES_REGENERATED",
          },
        });
      });

      return { backupCodes };
    },
  );

  // --- WebAuthn Security Keys (V2) ---

  r.get(
    "/api/v1/auth/webauthn",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["WebAuthn"],
        summary: "List registered WebAuthn security keys",
        response: {
          200: z.object({
            credentials: z.array(
              z.object({
                id: z.string().uuid(),
                credentialId: z.string(),
                name: z.string(),
                transports: z.array(z.string()),
                createdAt: z.string().datetime(),
                lastUsedAt: z.string().datetime().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const creds = await prisma.webauthnCredential.findMany({
        where: { userId: request.auth!.userId },
        orderBy: { createdAt: "desc" },
      });
      return {
        credentials: creds.map((c) => ({
          id: c.id,
          credentialId: c.credentialId,
          name: c.name,
          transports: c.transports,
          createdAt: c.createdAt.toISOString(),
          lastUsedAt: c.lastUsedAt ? c.lastUsedAt.toISOString() : null,
        })),
      };
    },
  );

  r.post(
    "/api/v1/auth/webauthn/register/options",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["WebAuthn"],
        summary: "Generate WebAuthn registration options backed by a 5-min single-use challenge",
        body: z.object({ rpId: z.string().optional() }).nullish(),
        response: {
          200: z.object({
            challengeId: z.string().uuid(),
            options: z.record(z.unknown()),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const user = await prisma.user.findUnique({
        where: { id: auth.userId },
        include: { webauthnCredentials: true },
      });
      if (!user) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
      }

      const requestedRpId = request.body?.rpId;
      const rpID =
        requestedRpId && config.webauthnRpIds.includes(requestedRpId)
          ? requestedRpId
          : resolveRpIdForRequest(request, config);

      const options = await generateRegistrationOptions({
        rpName: "VaultKey",
        rpID,
        userName: user.email,
        userID: new Uint8Array(Buffer.from(user.id, "utf8")),
        attestationType: "none",
        excludeCredentials: user.webauthnCredentials.map((c) => ({
          id: c.credentialId,
          transports: c.transports as AuthenticatorTransportFuture[],
        })),
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "preferred",
        },
      });

      const challengeRow = await prisma.authChallenge.create({
        data: {
          userId: user.id,
          type: "webauthn_reg",
          challenge: JSON.stringify({ challenge: options.challenge, rpId: rpID }),
          expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
        },
      });

      return {
        challengeId: challengeRow.id,
        options: options as unknown as Record<string, unknown>,
      };
    },
  );

  r.post(
    "/api/v1/auth/webauthn/register/verify",
    {
      config: authRateLimit,
      preHandler: [authenticate],
      schema: {
        tags: ["WebAuthn"],
        summary: "Verify WebAuthn registration response and store credential",
        body: z.object({
          challengeId: z.string().uuid(),
          name: z.string().trim().min(1).max(64).default("Security Key"),
          response: z.record(z.unknown()),
        }),
        response: {
          201: z.object({
            credential: z.object({
              id: z.string().uuid(),
              credentialId: z.string(),
              name: z.string(),
              transports: z.array(z.string()),
              createdAt: z.string().datetime(),
            }),
          }),
        },
      },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const now = new Date();
      const challengeRow = await prisma.authChallenge.findUnique({
        where: { id: request.body.challengeId },
      });

      if (
        !challengeRow ||
        challengeRow.userId !== auth.userId ||
        challengeRow.type !== "webauthn_reg" ||
        challengeRow.consumedAt !== null ||
        challengeRow.expiresAt <= now
      ) {
        throw new AppError(
          400,
          "WEBAUTHN_CHALLENGE_EXPIRED",
          "WebAuthn challenge is expired or invalid.",
        );
      }

      const parsedChallenge = JSON.parse(challengeRow.challenge) as {
        challenge: string;
        rpId: string;
      };

      const verification = await verifyRegistrationResponse({
        response: request.body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: parsedChallenge.challenge,
        expectedOrigin: config.webauthnOrigins,
        expectedRPID: config.webauthnRpIds,
        requireUserVerification: false,
      }).catch(() => null);

      if (!verification || !verification.verified || !verification.registrationInfo) {
        throw new AppError(
          400,
          "WEBAUTHN_VERIFY_FAILED",
          "WebAuthn registration verification failed.",
        );
      }

      const { credential } = verification.registrationInfo;

      const createdCred = await prisma.$transaction(async (tx) => {
        const consumed = await tx.authChallenge.updateMany({
          where: { id: challengeRow.id, consumedAt: null, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) {
          throw new AppError(400, "WEBAUTHN_CHALLENGE_EXPIRED", "WebAuthn challenge already used.");
        }

        const row = await tx.webauthnCredential.create({
          data: {
            userId: auth.userId,
            credentialId: credential.id,
            publicKey: Buffer.from(credential.publicKey),
            counter: BigInt(credential.counter),
            transports: credential.transports ?? [],
            name: request.body.name,
          },
        });

        await tx.auditEvent.create({
          data: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            eventType: "WEBAUTHN_REGISTERED",
            metadata: { credentialId: row.credentialId },
          },
        });

        return row;
      });

      return reply.status(201).send({
        credential: {
          id: createdCred.id,
          credentialId: createdCred.credentialId,
          name: createdCred.name,
          transports: createdCred.transports,
          createdAt: createdCred.createdAt.toISOString(),
        },
      });
    },
  );

  r.post(
    "/api/v1/auth/webauthn/login/options",
    {
      config: authRateLimit,
      schema: {
        tags: ["WebAuthn"],
        summary: "Generate WebAuthn authentication options for MFA login",
        body: z.object({
          mfaToken: z.string().min(1),
          rpId: z.string().optional(),
        }),
        response: {
          200: z.object({
            challengeId: z.string().uuid(),
            options: z.record(z.unknown()),
          }),
        },
      },
    },
    async (request) => {
      const requestedRpId = request.body.rpId;
      const rpID =
        requestedRpId && config.webauthnRpIds.includes(requestedRpId)
          ? requestedRpId
          : resolveRpIdForRequest(request, config);

      let claims;
      try {
        claims = await verifyMfaJwt(request.body.mfaToken, config.jwtAccessSecret);
      } catch {
        throw new AppError(401, "INVALID_MFA_TOKEN", "MFA token is invalid or expired.");
      }

      const userId = claims.sub;
      const challengeRow = await prisma.authChallenge.findUnique({
        where: { id: claims.jti },
      });
      if (
        !challengeRow ||
        challengeRow.userId !== userId ||
        challengeRow.type !== "mfa" ||
        challengeRow.consumedAt !== null ||
        challengeRow.expiresAt <= new Date()
      ) {
        throw new AppError(
          401,
          "MFA_CHALLENGE_EXPIRED",
          "MFA challenge is expired or already used.",
        );
      }

      const creds = await prisma.webauthnCredential.findMany({
        where: { userId },
      });

      const options = await generateAuthenticationOptions({
        rpID,
        allowCredentials: creds.map((c) => ({
          id: c.credentialId,
          transports: c.transports as AuthenticatorTransportFuture[],
        })),
        userVerification: "preferred",
      });

      const webauthnChallengeRow = await prisma.authChallenge.create({
        data: {
          userId,
          type: "webauthn_auth",
          challenge: JSON.stringify({ challenge: options.challenge, rpId: rpID }),
          expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
        },
      });

      return {
        challengeId: webauthnChallengeRow.id,
        options: options as unknown as Record<string, unknown>,
      };
    },
  );

  r.delete(
    "/api/v1/auth/webauthn/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["WebAuthn"],
        summary: "Remove a registered WebAuthn credential",
        params: z.object({
          id: z.string().uuid(),
        }),
        response: {
          200: z.object({ ok: z.literal(true) }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const cred = await prisma.webauthnCredential.findFirst({
        where: { id: request.params.id, userId: auth.userId },
      });
      if (!cred) {
        throw new AppError(404, "CREDENTIAL_NOT_FOUND", "WebAuthn credential not found.");
      }

      await prisma.$transaction(async (tx) => {
        await tx.webauthnCredential.delete({ where: { id: cred.id } });
        await tx.auditEvent.create({
          data: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            eventType: "WEBAUTHN_REMOVED",
            metadata: { credentialId: cred.credentialId },
          },
        });
      });

      return { ok: true as const };
    },
  );
}
