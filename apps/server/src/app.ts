import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { PrismaClient } from "@prisma/client";
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { randomUUID } from "node:crypto";
import { loadConfig, type ServerConfig } from "./config.js";
import { getPrisma } from "./db.js";
import { errorHandler } from "./middleware/error-handler.js";
import { createLogger } from "./middleware/logger.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerSecurityRoutes } from "./routes/security.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerVaultRoutes } from "./routes/vaults.js";
import { createEmailAdapter, type EmailAdapter } from "./services/email.js";
import { createFaviconAdapter, type FaviconAdapter } from "./services/favicon.js";
import { createHibpAdapter, type HibpAdapter } from "./services/hibp.js";

export interface BuildAppOptions {
  config?: ServerConfig;
  prisma?: PrismaClient;
  logger?: FastifyBaseLogger;
  emailAdapter?: EmailAdapter;
  hibpAdapter?: HibpAdapter;
  faviconAdapter?: FaviconAdapter;
}

export interface BuiltApp {
  app: FastifyInstance;
  config: ServerConfig;
  prisma: PrismaClient;
  emailAdapter: EmailAdapter;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  const config = options.config ?? loadConfig();
  const prisma = options.prisma ?? getPrisma(config.databaseUrl);
  const logger = (options.logger ?? createLogger()) as FastifyBaseLogger;

  const emailAdapter = options.emailAdapter ?? createEmailAdapter(config);
  const hibpAdapter = options.hibpAdapter ?? createHibpAdapter(config);
  const faviconAdapter = options.faviconAdapter ?? createFaviconAdapter(config);

  const app = Fastify({
    loggerInstance: logger,
    genReqId: () => randomUUID(),
    bodyLimit: 12 * 1024 * 1024, // 12 MiB (supports bulk import + encrypted item screenshots)
    trustProxy: config.isProd,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  await app.register(cookie);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "no-referrer" },
    hsts: config.isProd
      ? {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: true,
        }
      : false,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) {
        cb(null, true);
        return;
      }
      if (config.corsOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "X-VaultKey-Client"],
  });

  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: "1 minute",
  });

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "VaultKey Zero-Knowledge API",
        version: "0.1.0",
        description:
          "Zero-knowledge password manager REST API (/api/v1). Stores only client-encrypted ciphertexts and sync metadata.",
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  await app.register(swaggerUi, {
    routePrefix: "/api/v1/docs",
  });

  registerHealthRoutes(app, prisma);
  registerAuthRoutes(app, prisma, config, { email: emailAdapter });
  registerSessionRoutes(app, prisma, config);
  registerVaultRoutes(app, prisma, config);
  registerSecurityRoutes(app, prisma, config, {
    hibp: hibpAdapter,
    favicon: faviconAdapter,
  });

  return {
    app,
    config,
    prisma,
    emailAdapter,
  };
}
