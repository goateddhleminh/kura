import { z } from "zod";

const DEV_JWT_SECRET = "dev-jwt-access-secret-change-in-production-32bytes";
const DEV_CSRF_SECRET = "dev-csrf-hmac-secret-change-in-production-32bytes";
const DEV_PRELOGIN_SECRET = "dev-prelogin-hmac-secret-change-in-production-32bytes";
const DEV_APP_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const RawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default("0.0.0.0"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://vaultkey:vaultkey_dev_password@localhost:5432/vaultkey?schema=public"),
  DIRECT_URL: z.string().min(1).optional(),
  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  CSRF_SECRET: z.string().min(32).optional(),
  SERVER_PRELOGIN_SECRET: z.string().min(32).optional(),
  APP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "APP_ENCRYPTION_KEY must be 64 hex chars (32 bytes)")
    .optional(),
  CORS_ORIGINS: z
    .string()
    .default(
      "http://localhost:5173,http://localhost:1420,tauri://localhost,http://tauri.localhost",
    ),
  WEBAUTHN_RP_IDS: z.string().default("localhost,tauri.localhost"),
  WEBAUTHN_ORIGINS: z
    .string()
    .default(
      "http://localhost:5173,http://localhost:1420,http://tauri.localhost,tauri://localhost",
    ),
  HIBP_MODE: z.enum(["live", "mock"]).default("mock"),
  FAVICON_MODE: z.enum(["live", "mock"]).default("mock"),
  EMAIL_MODE: z.enum(["mock", "smtp"]).default("mock"),
  SMTP_HOST: z.string().min(1).default("localhost"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_FROM: z.string().min(1).default("VaultKey Security <no-reply@vaultkey.local>"),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
});

export interface ServerConfig {
  nodeEnv: "development" | "test" | "production";
  isProd: boolean;
  port: number;
  host: string;
  databaseUrl: string;
  directDatabaseUrl: string;
  jwtAccessSecret: string;
  csrfSecret: string;
  serverPreloginSecret: string;
  appEncryptionKey: Buffer;
  corsOrigins: string[];
  webauthnRpIds: string[];
  webauthnOrigins: string[];
  hibpMode: "live" | "mock";
  faviconMode: "live" | "mock";
  emailMode: "mock" | "smtp";
  smtpHost: string;
  smtpPort: number;
  smtpFrom: string;
  rateLimitMax: number;
  authRateLimitMax: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = RawEnvSchema.parse(env);
  const isProd = parsed.NODE_ENV === "production";

  if (isProd) {
    if (
      !parsed.JWT_ACCESS_SECRET ||
      !parsed.CSRF_SECRET ||
      !parsed.SERVER_PRELOGIN_SECRET ||
      !parsed.APP_ENCRYPTION_KEY
    ) {
      throw new Error(
        "In production, JWT_ACCESS_SECRET, CSRF_SECRET, SERVER_PRELOGIN_SECRET, and APP_ENCRYPTION_KEY must be explicitly configured.",
      );
    }
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    isProd,
    port: parsed.PORT,
    host: parsed.HOST,
    databaseUrl: parsed.DATABASE_URL,
    directDatabaseUrl: parsed.DIRECT_URL ?? parsed.DATABASE_URL,
    jwtAccessSecret: parsed.JWT_ACCESS_SECRET ?? DEV_JWT_SECRET,
    csrfSecret: parsed.CSRF_SECRET ?? DEV_CSRF_SECRET,
    serverPreloginSecret: parsed.SERVER_PRELOGIN_SECRET ?? DEV_PRELOGIN_SECRET,
    appEncryptionKey: Buffer.from(parsed.APP_ENCRYPTION_KEY ?? DEV_APP_ENCRYPTION_KEY, "hex"),
    corsOrigins: splitCsv(parsed.CORS_ORIGINS),
    webauthnRpIds: splitCsv(parsed.WEBAUTHN_RP_IDS),
    webauthnOrigins: splitCsv(parsed.WEBAUTHN_ORIGINS),
    hibpMode: parsed.HIBP_MODE,
    faviconMode: parsed.FAVICON_MODE,
    emailMode: parsed.EMAIL_MODE,
    smtpHost: parsed.SMTP_HOST,
    smtpPort: parsed.SMTP_PORT,
    smtpFrom: parsed.SMTP_FROM,
    rateLimitMax: parsed.RATE_LIMIT_MAX,
    authRateLimitMax: parsed.AUTH_RATE_LIMIT_MAX,
  };
}
