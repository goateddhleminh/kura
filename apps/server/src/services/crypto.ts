import argon2 from "argon2";
import { SignJWT, jwtVerify } from "jose";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export interface AccessJwtPayload {
  sub: string;
  sid: string;
  jti: string;
  scope: "access";
}

export interface MfaJwtPayload {
  sub: string;
  jti: string;
  scope: "mfa_verify";
}

let cachedDummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  if (!cachedDummyHashPromise) {
    cachedDummyHashPromise = argon2.hash("vaultkey-dummy-auth-key-for-timing-mitigation", {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
  }
  return cachedDummyHashPromise;
}

export async function hashAuthKey(authKey: string): Promise<string> {
  return argon2.hash(authKey, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyAuthKey(hash: string, authKey: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, authKey);
  } catch {
    return false;
  }
}

export async function verifyDummyAuthKey(authKey: string): Promise<void> {
  const dummyHash = await getDummyHash();
  try {
    await argon2.verify(dummyHash, authKey);
  } catch {
    // Always returns false / ignored
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function computePreloginFakeSalt(secret: string, email: string): string {
  const normalized = normalizeEmail(email);
  const digest = createHmac("sha256", secret).update(normalized, "utf8").digest();
  return digest.subarray(0, 16).toString("base64url");
}

export function sha256Base64Url(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("base64url");
}

export function hashIp(ip: string | undefined, secret: string): string | null {
  if (!ip) {
    return null;
  }
  return createHmac("sha256", secret).update(ip, "utf8").digest("hex");
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

function getSecretKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signAccessJwt(params: {
  userId: string;
  sessionId: string;
  jti: string;
  secret: string;
}): Promise<string> {
  return new SignJWT({ sid: params.sessionId, scope: "access" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(params.userId)
    .setJti(params.jti)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(getSecretKey(params.secret));
}

export async function verifyAccessJwt(token: string, secret: string): Promise<AccessJwtPayload> {
  const { payload } = await jwtVerify(token, getSecretKey(secret), {
    algorithms: ["HS256"],
  });
  if (
    typeof payload.sub !== "string" ||
    typeof payload["sid"] !== "string" ||
    typeof payload.jti !== "string" ||
    payload["scope"] !== "access"
  ) {
    throw new Error("Invalid access token claims");
  }
  return {
    sub: payload.sub,
    sid: payload["sid"],
    jti: payload.jti,
    scope: "access",
  };
}

export async function signMfaJwt(params: {
  userId: string;
  challengeId: string;
  secret: string;
}): Promise<string> {
  return new SignJWT({ scope: "mfa_verify" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(params.userId)
    .setJti(params.challengeId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(getSecretKey(params.secret));
}

export async function verifyMfaJwt(token: string, secret: string): Promise<MfaJwtPayload> {
  const { payload } = await jwtVerify(token, getSecretKey(secret), {
    algorithms: ["HS256"],
  });
  if (
    typeof payload.sub !== "string" ||
    typeof payload.jti !== "string" ||
    payload["scope"] !== "mfa_verify"
  ) {
    throw new Error("Invalid MFA token claims");
  }
  return {
    sub: payload.sub,
    jti: payload.jti,
    scope: "mfa_verify",
  };
}

export function createCsrfToken(csrfSecret: string): string {
  const nonce = randomBytes(24).toString("base64url");
  const sig = createHmac("sha256", csrfSecret).update(nonce, "utf8").digest("base64url");
  return `${nonce}.${sig}`;
}

export function verifyCsrfToken(
  cookieValue: string,
  headerValue: string,
  csrfSecret: string,
): boolean {
  if (!cookieValue || !headerValue) {
    return false;
  }
  const cookieBuf = Buffer.from(cookieValue, "utf8");
  const headerBuf = Buffer.from(headerValue, "utf8");
  if (cookieBuf.length !== headerBuf.length || !timingSafeEqual(cookieBuf, headerBuf)) {
    return false;
  }
  const dotIdx = cookieValue.indexOf(".");
  if (dotIdx <= 0) {
    return false;
  }
  const nonce = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  const expectedSig = createHmac("sha256", csrfSecret).update(nonce, "utf8").digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return timingSafeEqual(sigBuf, expBuf);
}

export function encryptAtRest(plaintext: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new Error("APP_ENCRYPTION_KEY must be 32 bytes");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptAtRest(encoded: string, key: Buffer): string {
  if (key.length !== 32) {
    throw new Error("APP_ENCRYPTION_KEY must be 32 bytes");
  }
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted-at-rest payload format");
  }
  const [, ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || !ctB64) {
    throw new Error("Incomplete encrypted-at-rest payload");
  }
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(ctB64, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plain.toString("utf8");
}

const BACKUP_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateBackupCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(8);
    let raw = "";
    for (let j = 0; j < 8; j++) {
      const idx = (bytes[j] ?? 0) % BACKUP_CODE_ALPHABET.length;
      raw += BACKUP_CODE_ALPHABET[idx] ?? "2";
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function normalizeBackupCode(code: string): string {
  return code.replace(/[\s-]+/g, "").toUpperCase();
}

export async function hashBackupCodes(codes: string[]): Promise<string[]> {
  return Promise.all(
    codes.map((c) =>
      argon2.hash(normalizeBackupCode(c), {
        type: argon2.argon2id,
        memoryCost: 16384,
        timeCost: 2,
        parallelism: 1,
      }),
    ),
  );
}

export async function consumeMatchingBackupCode(
  hashes: string[],
  inputCode: string,
): Promise<{ matched: boolean; remainingHashes: string[] }> {
  const normalized = normalizeBackupCode(inputCode);
  for (let i = 0; i < hashes.length; i++) {
    const hash = hashes[i];
    if (!hash) continue;
    try {
      if (await argon2.verify(hash, normalized)) {
        const remainingHashes = [...hashes.slice(0, i), ...hashes.slice(i + 1)];
        return { matched: true, remainingHashes };
      }
    } catch {
      // Ignore malformed hash entry
    }
  }
  return { matched: false, remainingHashes: hashes };
}
