import pino, { type DestinationStream, type LoggerOptions } from "pino";

export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-csrf-token"]',
  "res.headers['set-cookie']",
  "authorization",
  "cookie",
  "authKey",
  "oldAuthKey",
  "newAuthKey",
  "password",
  "masterPassword",
  "totpCode",
  "refreshToken",
  "totpSecret",
  "mfaToken",
  "code",
  "backupCode",
  "*.authKey",
  "*.oldAuthKey",
  "*.newAuthKey",
  "*.password",
  "*.masterPassword",
  "*.totpCode",
  "*.refreshToken",
  "*.totpSecret",
  "*.mfaToken",
  "*.code",
  "*.backupCode",
  "*.authorization",
  "*.cookie",
];

export function createLoggerOptions(level = "info"): LoggerOptions {
  return {
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
  };
}

export function createLogger(stream?: DestinationStream, level = "info") {
  const opts = createLoggerOptions(level);
  return stream ? pino(opts, stream) : pino(opts);
}
