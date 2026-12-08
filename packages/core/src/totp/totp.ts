import { toBufferSource, zeroize } from "../crypto/encoding.js";

export type TotpAlgorithm = "SHA-1" | "SHA-256" | "SHA-512";

export interface TotpConfig {
  secret: string; // Base32 secret
  algorithm?: TotpAlgorithm;
  digits?: 6 | 8;
  period?: number;
  issuer?: string;
  accountName?: string;
}

export interface TotpCodeResult {
  code: string;
  period: number;
  remainingSeconds: number;
  counter: number;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_MAP: Record<string, number> = (() => {
  const map: Record<string, number> = {};
  for (let i = 0; i < BASE32_ALPHABET.length; i++) {
    const ch = BASE32_ALPHABET[i];
    if (ch) {
      map[ch] = i;
    }
  }
  return map;
})();

export function decodeBase32(input: string): Uint8Array {
  const cleaned = input
    .replace(/[\s-]+/g, "")
    .replace(/=+$/g, "")
    .toUpperCase();
  if (cleaned.length === 0) {
    throw new Error("Base32 secret cannot be empty");
  }

  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i] ?? "";
    const idx = BASE32_MAP[ch];
    if (idx === undefined) {
      throw new Error(`Invalid Base32 character: "${ch}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(out);
}

export function encodeBase32(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return "";
  }
  let bits = 0;
  let value = 0;
  let out = "";

  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | (bytes[i] ?? 0);
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 0x1f] ?? "";
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f] ?? "";
  }
  return out;
}

export function normalizeTotpAlgorithm(alg?: string | null): TotpAlgorithm {
  const upper = (alg ?? "SHA1").trim().toUpperCase();
  if (upper === "SHA1" || upper === "SHA-1") return "SHA-1";
  if (upper === "SHA256" || upper === "SHA-256") return "SHA-256";
  if (upper === "SHA512" || upper === "SHA-512") return "SHA-512";
  throw new Error(`Unsupported TOTP algorithm: ${alg}`);
}

function uriAlgorithmParam(alg: TotpAlgorithm): string {
  switch (alg) {
    case "SHA-1":
      return "SHA1";
    case "SHA-256":
      return "SHA256";
    case "SHA-512":
      return "SHA512";
  }
}

/**
 * Generates an RFC 4226 HOTP code for a 64-bit counter.
 */
export async function generateHotp(
  secretBytes: Uint8Array,
  counter: number,
  options?: { algorithm?: TotpAlgorithm; digits?: 6 | 8 },
): Promise<string> {
  const algorithm = options?.algorithm ?? "SHA-1";
  const digits = options?.digits ?? 6;
  if (digits !== 6 && digits !== 8) {
    throw new RangeError(`TOTP digits must be 6 or 8, got ${digits}`);
  }
  if (!Number.isInteger(counter) || counter < 0) {
    throw new RangeError(`HOTP counter must be a non-negative integer, got ${counter}`);
  }

  const counterBuf = new Uint8Array(8);
  const view = new DataView(counterBuf.buffer);
  const high = Math.floor(counter / 0x1_0000_0000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const keySource = toBufferSource(secretBytes);
  try {
    const hmacKey = await globalThis.crypto.subtle.importKey(
      "raw",
      keySource,
      { name: "HMAC", hash: { name: algorithm } },
      false,
      ["sign"],
    );
    const sig = await globalThis.crypto.subtle.sign("HMAC", hmacKey, counterBuf);
    const hmac = new Uint8Array(sig);
    const lastByte = hmac[hmac.length - 1] ?? 0;
    const offset = lastByte & 0x0f;
    const b0 = (hmac[offset] ?? 0) & 0x7f;
    const b1 = hmac[offset + 1] ?? 0;
    const b2 = hmac[offset + 2] ?? 0;
    const b3 = hmac[offset + 3] ?? 0;
    const binary = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    const mod = 10 ** digits;
    return (binary % mod).toString().padStart(digits, "0");
  } finally {
    zeroize(keySource);
  }
}

/**
 * Generates an RFC 6238 TOTP code and remaining validity seconds.
 */
export async function generateTotp(
  configOrUri: TotpConfig | string,
  timestampMs: number = Date.now(),
): Promise<TotpCodeResult> {
  const config: TotpConfig =
    typeof configOrUri === "string"
      ? configOrUri.trim().toLowerCase().startsWith("otpauth://")
        ? parseOtpAuthUri(configOrUri)
        : { secret: configOrUri }
      : configOrUri;

  const algorithm = config.algorithm ?? "SHA-1";
  const digits = config.digits ?? 6;
  const period = config.period ?? 30;
  if (!Number.isInteger(period) || period <= 0) {
    throw new RangeError(`TOTP period must be a positive integer, got ${period}`);
  }

  const epochSeconds = Math.floor(timestampMs / 1000);
  const counter = Math.floor(epochSeconds / period);
  const remainingSeconds = period - (epochSeconds % period);

  const secretBytes = decodeBase32(config.secret);
  try {
    const code = await generateHotp(secretBytes, counter, { algorithm, digits });
    return {
      code,
      period,
      remainingSeconds,
      counter,
    };
  } finally {
    zeroize(secretBytes);
  }
}

export function parseOtpAuthUri(uri: string): TotpConfig {
  let url: URL;
  try {
    url = new URL(uri.trim());
  } catch {
    throw new Error("Invalid otpauth URI");
  }

  if (url.protocol !== "otpauth:") {
    throw new Error(`Expected otpauth: protocol, got ${url.protocol}`);
  }

  const kind = url.hostname.toLowerCase();
  if (kind !== "totp") {
    throw new Error(`Unsupported OTP type "${kind}", expected "totp"`);
  }

  const rawLabel = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  let labelIssuer: string | undefined;
  let accountName: string | undefined;
  const colonIdx = rawLabel.indexOf(":");
  if (colonIdx !== -1) {
    labelIssuer = rawLabel.slice(0, colonIdx).trim() || undefined;
    accountName = rawLabel.slice(colonIdx + 1).trim() || undefined;
  } else if (rawLabel.trim().length > 0) {
    accountName = rawLabel.trim();
  }

  const secret = url.searchParams.get("secret")?.trim() ?? "";
  if (!secret) {
    throw new Error("otpauth URI missing required secret parameter");
  }
  // Validate Base32 syntax early
  const decoded = decodeBase32(secret);
  zeroize(decoded);

  const issuer = url.searchParams.get("issuer")?.trim() || labelIssuer;
  const algorithm = normalizeTotpAlgorithm(url.searchParams.get("algorithm"));
  const digitsRaw = url.searchParams.get("digits");
  if (digitsRaw !== null && !/^\d+$/.test(digitsRaw)) {
    throw new Error(`Unsupported TOTP digits "${digitsRaw}", expected 6 or 8`);
  }
  const digitsNum = digitsRaw !== null ? Number.parseInt(digitsRaw, 10) : 6;
  if (digitsNum !== 6 && digitsNum !== 8) {
    throw new Error(`Unsupported TOTP digits "${digitsRaw}", expected 6 or 8`);
  }

  const periodRaw = url.searchParams.get("period");
  if (periodRaw !== null && !/^\d+$/.test(periodRaw)) {
    throw new Error(`Invalid TOTP period "${periodRaw}"`);
  }
  const period = periodRaw !== null ? Number.parseInt(periodRaw, 10) : 30;
  if (!Number.isInteger(period) || period <= 0) {
    throw new Error(`Invalid TOTP period "${periodRaw}"`);
  }

  return {
    secret: secret.replace(/[\s-]+/g, "").toUpperCase(),
    algorithm,
    digits: digitsNum,
    period,
    issuer,
    accountName,
  };
}

export function serializeOtpAuthUri(config: TotpConfig): string {
  const secret = config.secret
    .replace(/[\s-]+/g, "")
    .replace(/=+$/g, "")
    .toUpperCase();
  // Validate Base32
  const decoded = decodeBase32(secret);
  zeroize(decoded);

  const algorithm = config.algorithm ?? "SHA-1";
  const digits = config.digits ?? 6;
  const period = config.period ?? 30;

  const issuer = config.issuer?.trim();
  const account = config.accountName?.trim() || "account";
  const label = issuer
    ? `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
    : encodeURIComponent(account);

  const params = new URLSearchParams();
  params.set("secret", secret);
  if (issuer) {
    params.set("issuer", issuer);
  }
  params.set("algorithm", uriAlgorithmParam(algorithm));
  params.set("digits", String(digits));
  params.set("period", String(period));

  return `otpauth://totp/${label}?${params.toString()}`;
}
