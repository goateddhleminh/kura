import type { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";

export function registerHealthRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/v1/health",
    {
      schema: {
        tags: ["System"],
        summary: "Health check including database connectivity",
        response: {
          200: z.object({
            status: z.literal("ok"),
            db: z.literal("up"),
          }),
        },
      },
    },
    async () => {
      await prisma.$queryRaw`SELECT 1`;
      return { status: "ok" as const, db: "up" as const };
    },
  );
}
