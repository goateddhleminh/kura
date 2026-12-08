import { z } from "zod";

export const MIN_ARGON2_MEMORY_KIB = 65536;
export const MIN_ARGON2_ITERATIONS = 3;
export const REQUIRED_ARGON2_PARALLELISM = 1;

export const AeadAlgorithmSchema = z.enum(["xchacha20poly1305", "aes256gcm"]);
export type AeadAlgorithm = z.infer<typeof AeadAlgorithmSchema>;

export const KdfParamsSchema = z.object({
  algorithm: z.literal("argon2id"),
  memoryKiB: z.number().int().min(MIN_ARGON2_MEMORY_KIB),
  iterations: z.number().int().min(MIN_ARGON2_ITERATIONS),
  parallelism: z.literal(REQUIRED_ARGON2_PARALLELISM),
});
export type KdfParams = z.infer<typeof KdfParamsSchema>;

export const DEFAULT_KDF_PARAMS: KdfParams = {
  algorithm: "argon2id",
  memoryKiB: MIN_ARGON2_MEMORY_KIB,
  iterations: MIN_ARGON2_ITERATIONS,
  parallelism: REQUIRED_ARGON2_PARALLELISM,
};

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export const EncryptedEnvelopeSchema = z.object({
  v: z.literal(1),
  alg: AeadAlgorithmSchema,
  nonce: z.string().regex(BASE64URL_RE, "Invalid base64url nonce"),
  ciphertext: z.string().regex(BASE64URL_RE, "Invalid base64url ciphertext"),
});
export type EncryptedEnvelope = z.infer<typeof EncryptedEnvelopeSchema>;

export const RecoveryWrappedEnvelopeSchema = EncryptedEnvelopeSchema.extend({
  kdf: z.literal("hkdf-sha256"),
  recoverySalt: z.string().regex(BASE64URL_RE, "Invalid base64url recoverySalt"),
});
export type RecoveryWrappedEnvelope = z.infer<typeof RecoveryWrappedEnvelopeSchema>;

export const WireEncryptedRecordSchema = z.object({
  encryptedBlob: z.string().regex(/^v1:[A-Za-z0-9_-]+$/, "Invalid encryptedBlob wire format"),
  nonce: z
    .string()
    .regex(/^(xchacha20poly1305|aes256gcm):[A-Za-z0-9_-]+$/, "Invalid nonce wire format"),
});
export type WireEncryptedRecord = z.infer<typeof WireEncryptedRecordSchema>;
