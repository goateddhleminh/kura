import type { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { ServerConfig } from "../config.js";
import { buildAuthenticateHook } from "../middleware/auth.js";
import type { FaviconAdapter } from "../services/favicon.js";
import type { HibpAdapter } from "../services/hibp.js";

export function registerSecurityRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  config: ServerConfig,
  deps: {
    hibp: HibpAdapter;
    favicon: FaviconAdapter;
  },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const authenticate = buildAuthenticateHook(prisma, config);

  r.get(
    "/api/v1/security/hibp/:prefix",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Security"],
        summary: "Privacy-preserving HIBP k-anonymity 5-char SHA-1 prefix proxy",
        params: z.object({
          prefix: z.string().regex(/^[0-9A-Fa-f]{5}$/, "Prefix must be 5 hex characters"),
        }),
      },
    },
    async (request, reply) => {
      const body = await deps.hibp.queryPrefix(request.params.prefix);
      return reply
        .header("content-type", "text/plain; charset=utf-8")
        .header("cache-control", "public, max-age=3600")
        .send(body);
    },
  );

  r.get(
    "/api/v1/proxy/favicon",
    {
      preHandler: [authenticate],
      schema: {
        tags: ["Security"],
        summary: "Privacy-preserving favicon proxy with strict SSRF protection",
        querystring: z.object({
          domain: z.string().min(1).max(253),
        }),
      },
    },
    async (request, reply) => {
      const result = await deps.favicon.fetchFavicon(request.query.domain);
      return reply
        .header("content-type", result.contentType)
        .header("cache-control", "public, max-age=86400")
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "default-src 'none'; sandbox")
        .send(result.body);
    },
  );
}
