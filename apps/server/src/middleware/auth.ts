import type { PrismaClient } from "@prisma/client";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { ServerConfig } from "../config.js";
import { createCsrfToken, hashIp, verifyAccessJwt, verifyCsrfToken } from "../services/crypto.js";
import { AppError } from "./error-handler.js";

export interface AuthenticatedContext {
  userId: string;
  sessionId: string;
  jti: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthenticatedContext;
  }
}

export const REFRESH_COOKIE_NAME = "vk_refresh";
export const CSRF_COOKIE_NAME = "vk_csrf";
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function isDesktopClient(request: FastifyRequest): boolean {
  const header = request.headers["x-vaultkey-client"];
  return typeof header === "string" && header.trim().toLowerCase() === "desktop";
}

export function setAuthCookies(
  reply: FastifyReply,
  config: ServerConfig,
  refreshToken: string,
): void {
  const csrfToken = createCsrfToken(config.csrfSecret);
  reply.setCookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: "strict",
    path: "/api/v1/auth",
    secure: config.isProd,
    maxAge: REFRESH_TTL_SECONDS,
  });
  reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: "strict",
    path: "/",
    secure: config.isProd,
    maxAge: REFRESH_TTL_SECONDS,
  });
}

export function clearAuthCookies(reply: FastifyReply, config: ServerConfig): void {
  reply.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "strict",
    path: "/api/v1/auth",
    secure: config.isProd,
  });
  reply.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    sameSite: "strict",
    path: "/",
    secure: config.isProd,
  });
}

export function requireCsrfIfCookieClient(request: FastifyRequest, config: ServerConfig): void {
  if (isDesktopClient(request)) {
    return;
  }
  const csrfCookie = request.cookies?.[CSRF_COOKIE_NAME] ?? "";
  const csrfHeaderRaw = request.headers["x-csrf-token"];
  const csrfHeader = typeof csrfHeaderRaw === "string" ? csrfHeaderRaw : "";
  if (!verifyCsrfToken(csrfCookie, csrfHeader, config.csrfSecret)) {
    throw new AppError(403, "CSRF_INVALID", "Invalid or missing CSRF token.");
  }
}

export function buildAuthenticateHook(prisma: PrismaClient, config: ServerConfig) {
  return async function authenticate(request: FastifyRequest): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new AppError(401, "UNAUTHORIZED", "Missing or invalid authorization header.");
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      throw new AppError(401, "UNAUTHORIZED", "Missing access token.");
    }

    let claims;
    try {
      claims = await verifyAccessJwt(token, config.jwtAccessSecret);
    } catch {
      throw new AppError(401, "INVALID_TOKEN", "Access token is invalid or expired.");
    }

    const session = await prisma.session.findUnique({
      where: { id: claims.sid },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        lastActiveAt: true,
      },
    });

    if (!session || session.userId !== claims.sub) {
      throw new AppError(401, "UNAUTHORIZED", "Session not found.");
    }
    if (session.revokedAt !== null) {
      throw new AppError(401, "SESSION_REVOKED", "Session has been revoked.");
    }

    const now = Date.now();
    if (now - session.lastActiveAt.getTime() > 60_000) {
      await prisma.session.update({
        where: { id: session.id },
        data: { lastActiveAt: new Date(now) },
      });
    }

    request.auth = {
      userId: claims.sub,
      sessionId: claims.sid,
      jti: claims.jti,
    };
  };
}

export function extractDeviceContext(
  request: FastifyRequest,
  config: ServerConfig,
  device?: { deviceName?: string; deviceType?: "web" | "desktop"; platform?: string },
) {
  const userAgent =
    typeof request.headers["user-agent"] === "string"
      ? request.headers["user-agent"].slice(0, 512)
      : null;
  const desktop = isDesktopClient(request);

  return {
    deviceName: device?.deviceName ?? (desktop ? "VaultKey Desktop" : "Web Browser"),
    deviceType: device?.deviceType ?? (desktop ? "desktop" : "web"),
    platform: device?.platform ?? (desktop ? "windows" : "web"),
    userAgent,
    ipHash: hashIp(request.ip, config.serverPreloginSecret),
  };
}
