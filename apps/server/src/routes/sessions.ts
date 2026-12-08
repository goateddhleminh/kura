import type { PrismaClient } from "@prisma/client";
import { SessionDtoSchema } from "@vaultkey/core";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { ServerConfig } from "../config.js";
import { buildAuthenticateHook } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";

export function registerSessionRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  config: ServerConfig,
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const authenticate = buildAuthenticateHook(prisma, config);

  r.get(
    "/api/v1/sessions",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Sessions"],
        summary: "List active sessions/devices for the authenticated user",
        response: {
          200: z.object({
            sessions: z.array(SessionDtoSchema),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const rows = await prisma.session.findMany({
        where: { userId: auth.userId, revokedAt: null },
        orderBy: { lastActiveAt: "desc" },
      });

      return {
        sessions: rows.map((s) => ({
          id: s.id,
          deviceName: s.deviceName,
          deviceType: s.deviceType === "desktop" ? ("desktop" as const) : ("web" as const),
          platform: s.platform,
          lastActiveAt: s.lastActiveAt.toISOString(),
          createdAt: s.createdAt.toISOString(),
          current: s.id === auth.sessionId,
        })),
      };
    },
  );

  r.delete(
    "/api/v1/sessions/:id",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Sessions"],
        summary: "Revoke a specific session immediately",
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
      const targetId = request.params.id;
      const now = new Date();

      const session = await prisma.session.findFirst({
        where: { id: targetId, userId: auth.userId },
      });
      if (!session) {
        throw new AppError(404, "SESSION_NOT_FOUND", "Session not found.");
      }

      await prisma.$transaction(async (tx) => {
        await tx.session.update({
          where: { id: targetId },
          data: { revokedAt: now },
        });
        await tx.refreshToken.updateMany({
          where: { sessionId: targetId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.auditEvent.create({
          data: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            eventType: "SESSION_REVOKED",
            metadata: { revokedSessionId: targetId },
          },
        });
      });

      return { ok: true as const };
    },
  );

  r.delete(
    "/api/v1/sessions",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Sessions"],
        summary: "Revoke all sessions except the current one",
        response: {
          200: z.object({
            ok: z.literal(true),
            revokedCount: z.number().int().nonnegative(),
          }),
        },
      },
    },
    async (request) => {
      const auth = request.auth!;
      const now = new Date();

      const result = await prisma.$transaction(async (tx) => {
        const updated = await tx.session.updateMany({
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
            eventType: "OTHER_SESSIONS_REVOKED",
            metadata: { revokedCount: updated.count },
          },
        });
        return updated.count;
      });

      return { ok: true as const, revokedCount: result };
    },
  );
}
