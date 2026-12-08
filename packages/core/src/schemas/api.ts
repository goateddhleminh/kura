import { z } from "zod";
import { KdfParamsSchema } from "./crypto.js";
import { ItemTypeSchema, VaultTypeSchema } from "./items.js";

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.unknown()).optional(),
    requestId: z.string().optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const PreloginRequestSchema = z.object({
  email: z.string().trim().email(),
});
export type PreloginRequest = z.infer<typeof PreloginRequestSchema>;

export const PreloginResponseSchema = z.object({
  kdfAlgorithm: z.literal("argon2id"),
  kdfMemoryKiB: z.number().int().min(65536),
  kdfIterations: z.number().int().min(3),
  kdfParallelism: z.literal(1),
  salt: z.string().min(1),
});
export type PreloginResponse = z.infer<typeof PreloginResponseSchema>;

export const DeviceMetadataSchema = z.object({
  deviceName: z.string().min(1).max(128).default("Unknown Device"),
  deviceType: z.enum(["web", "desktop"]).default("web"),
  platform: z.string().min(1).max(64).default("web"),
});
export type DeviceMetadata = z.infer<typeof DeviceMetadataSchema>;

export const RegisterRequestSchema = z.object({
  email: z.string().trim().email(),
  locale: z.enum(["en", "vi"]).default("en"),
  authKey: z.string().min(1),
  kdfParams: KdfParamsSchema,
  salt: z.string().min(1),
  wrappedVaultKey: z.string().min(1),
  wrappedVaultKeyByRecovery: z.string().min(1).nullable().optional(),
  publicKey: z.string().min(1),
  wrappedPrivateKey: z.string().min(1),
  personalVault: z.object({
    id: z.string().uuid(),
    encryptedName: z.string().min(1),
    nonce: z.string().min(1),
  }),
  device: DeviceMetadataSchema.optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email(),
  authKey: z.string().min(1),
  device: DeviceMetadataSchema.optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const MfaMethodSchema = z.enum(["totp", "backup_code", "webauthn"]);
export type MfaMethod = z.infer<typeof MfaMethodSchema>;

export const UserSummarySchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  locale: z.string(),
});
export type UserSummary = z.infer<typeof UserSummarySchema>;

export const SessionDtoSchema = z.object({
  id: z.string().uuid(),
  deviceName: z.string(),
  deviceType: z.enum(["web", "desktop"]),
  platform: z.string(),
  lastActiveAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  current: z.boolean().optional(),
});
export type SessionDto = z.infer<typeof SessionDtoSchema>;

export const SyncUserKeysSchema = z.object({
  kdfAlgorithm: z.literal("argon2id"),
  kdfMemoryKiB: z.number().int().min(65536),
  kdfIterations: z.number().int().min(3),
  kdfParallelism: z.literal(1),
  salt: z.string().min(1),
  wrappedVaultKey: z.string().min(1),
  wrappedVaultKeyByRecovery: z.string().nullable(),
  publicKey: z.string().min(1),
  wrappedPrivateKey: z.string().min(1),
  keyVersion: z.number().int().min(1),
});
export type SyncUserKeys = z.infer<typeof SyncUserKeysSchema>;

export const AuthSuccessResponseSchema = z.object({
  status: z.literal("authenticated"),
  user: UserSummarySchema,
  personalVaultId: z.string().uuid(),
  keys: SyncUserKeysSchema,
  session: SessionDtoSchema,
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
});
export type AuthSuccessResponse = z.infer<typeof AuthSuccessResponseSchema>;

export const LoginMfaRequiredResponseSchema = z.object({
  status: z.literal("mfa_required"),
  mfaToken: z.string().min(1),
  methods: z.array(MfaMethodSchema).min(1),
});
export type LoginMfaRequiredResponse = z.infer<typeof LoginMfaRequiredResponseSchema>;

export const LoginResponseSchema = z.discriminatedUnion("status", [
  AuthSuccessResponseSchema,
  LoginMfaRequiredResponseSchema,
]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const MfaVerifyRequestSchema = z.object({
  mfaToken: z.string().min(1),
  method: MfaMethodSchema,
  code: z.string().min(1).optional(),
  webauthnResponse: z.unknown().optional(),
});
export type MfaVerifyRequest = z.infer<typeof MfaVerifyRequestSchema>;

export const RefreshRequestSchema = z.object({
  refreshToken: z.string().min(1).optional(),
});
export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  oldAuthKey: z.string().min(1),
  newAuthKey: z.string().min(1),
  newKdfParams: KdfParamsSchema,
  newSalt: z.string().min(1),
  newWrappedVaultKey: z.string().min(1),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const DeleteAccountRequestSchema = z.object({
  authKey: z.string().min(1),
  totpCode: z.string().optional(),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

export const SyncEntityItemSchema = z.object({
  id: z.string().uuid(),
  vaultId: z.string().uuid(),
  folderId: z.string().uuid().nullable(),
  type: ItemTypeSchema,
  encryptedBlob: z.string().min(1),
  nonce: z.string().min(1),
  revision: z.number().int().min(1),
  syncSeq: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type SyncEntityItem = z.infer<typeof SyncEntityItemSchema>;

export const SyncEntityFolderSchema = z.object({
  id: z.string().uuid(),
  vaultId: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
  revision: z.number().int().min(1),
  syncSeq: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type SyncEntityFolder = z.infer<typeof SyncEntityFolderSchema>;

export const SyncEntityTagSchema = z.object({
  id: z.string().uuid(),
  vaultId: z.string().uuid(),
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
  revision: z.number().int().min(1),
  syncSeq: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type SyncEntityTag = z.infer<typeof SyncEntityTagSchema>;

export const SyncVaultSchema = z.object({
  id: z.string().uuid(),
  type: VaultTypeSchema,
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
  role: z.enum(["owner", "admin", "editor", "viewer"]),
  wrappedVaultKey: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SyncVault = z.infer<typeof SyncVaultSchema>;

export const SyncPurgedIdsSchema = z.object({
  items: z.array(z.string().uuid()),
  folders: z.array(z.string().uuid()),
  tags: z.array(z.string().uuid()),
});
export type SyncPurgedIds = z.infer<typeof SyncPurgedIdsSchema>;

export const SyncResponseSchema = z.object({
  serverTime: z.string().datetime(),
  nextCursor: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  vault: SyncVaultSchema,
  keys: SyncUserKeysSchema,
  items: z.array(SyncEntityItemSchema),
  folders: z.array(SyncEntityFolderSchema),
  tags: z.array(SyncEntityTagSchema),
  purgedIds: SyncPurgedIdsSchema,
});
export type SyncResponse = z.infer<typeof SyncResponseSchema>;

export const CreateItemRequestSchema = z.object({
  id: z.string().uuid(),
  folderId: z.string().uuid().nullable().optional(),
  type: ItemTypeSchema,
  encryptedBlob: z.string().min(1),
  nonce: z.string().min(1),
});
export type CreateItemRequest = z.infer<typeof CreateItemRequestSchema>;

export const UpdateItemRequestSchema = z.object({
  folderId: z.string().uuid().nullable().optional(),
  type: ItemTypeSchema.optional(),
  encryptedBlob: z.string().min(1),
  nonce: z.string().min(1),
  baseRevision: z.number().int().min(1),
});
export type UpdateItemRequest = z.infer<typeof UpdateItemRequestSchema>;

export const CreateFolderRequestSchema = z.object({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable().optional(),
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
});
export type CreateFolderRequest = z.infer<typeof CreateFolderRequestSchema>;

export const UpdateFolderRequestSchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
  baseRevision: z.number().int().min(1),
});
export type UpdateFolderRequest = z.infer<typeof UpdateFolderRequestSchema>;

export const CreateTagRequestSchema = z.object({
  id: z.string().uuid(),
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
});
export type CreateTagRequest = z.infer<typeof CreateTagRequestSchema>;

export const UpdateTagRequestSchema = z.object({
  encryptedName: z.string().min(1),
  nonce: z.string().min(1),
  baseRevision: z.number().int().min(1),
});
export type UpdateTagRequest = z.infer<typeof UpdateTagRequestSchema>;

export const BulkImportRequestSchema = z.object({
  folders: z.array(CreateFolderRequestSchema).default([]),
  tags: z.array(CreateTagRequestSchema).default([]),
  items: z.array(CreateItemRequestSchema).max(500),
});
export type BulkImportRequest = z.infer<typeof BulkImportRequestSchema>;

export const ItemVersionDtoSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  vaultId: z.string().uuid(),
  revision: z.number().int().min(1),
  encryptedBlob: z.string().min(1),
  nonce: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type ItemVersionDto = z.infer<typeof ItemVersionDtoSchema>;

export const RevisionConflictResponseSchema = z.object({
  error: z.object({
    code: z.literal("REVISION_CONFLICT"),
    message: z.string(),
    details: z.record(z.unknown()).optional(),
    requestId: z.string().optional(),
  }),
  serverEntity: z.union([SyncEntityItemSchema, SyncEntityFolderSchema, SyncEntityTagSchema]),
});
export type RevisionConflictResponse = z.infer<typeof RevisionConflictResponseSchema>;
