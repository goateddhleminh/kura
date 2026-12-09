import { z } from "zod";

export const ItemTypeSchema = z.enum(["login", "card", "note", "identity", "wifi", "license"]);
export type ItemType = z.infer<typeof ItemTypeSchema>;

export const CustomFieldTypeSchema = z.enum(["text", "hidden", "url", "date"]);
export type CustomFieldType = z.infer<typeof CustomFieldTypeSchema>;

export const CustomFieldSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  value: z.string(),
  type: CustomFieldTypeSchema.default("text"),
  isDisabled: z.boolean().optional(),
});
export type CustomField = z.infer<typeof CustomFieldSchema>;

export const MAX_ITEM_IMAGES = 6;
export const MAX_ITEM_IMAGE_DATA_URL_LENGTH = 700_000;

export const VaultItemImageSchema = z.object({
  id: z.string().min(1),
  /** Client-compressed WebP/JPEG/PNG data URI stored inside the encrypted item blob. */
  dataUrl: z
    .string()
    .max(MAX_ITEM_IMAGE_DATA_URL_LENGTH)
    .refine(
      (v) => /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v),
      "Only base64 WebP, JPEG, or PNG data URLs are allowed",
    ),
  caption: z.string().max(120).default(""),
  width: z.number().int().positive().max(4096).optional(),
  height: z.number().int().positive().max(4096).optional(),
  addedAt: z.string().datetime(),
});
export type VaultItemImage = z.infer<typeof VaultItemImageSchema>;

export const BaseItemFieldsSchema = z.object({
  id: z.string().uuid(),
  vaultId: z.string().uuid(),
  folderId: z.string().uuid().nullable().default(null),
  tagIds: z.array(z.string().uuid()).default([]),
  name: z.string(),
  favorite: z.boolean().default(false),
  note: z.string().default(""),
  customFields: z.array(CustomFieldSchema).default([]),
  images: z.array(VaultItemImageSchema).max(MAX_ITEM_IMAGES).optional(),
  conflictOf: z.string().uuid().optional(),
  conflictDetectedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type BaseItemFields = z.infer<typeof BaseItemFieldsSchema>;

export const LoginMethodSchema = z.enum([
  "password",
  "google",
  "apple",
  "microsoft",
  "github",
  "discord",
  "steam",
  "facebook",
]);
export type LoginMethod = z.infer<typeof LoginMethodSchema>;

export const LoginItemSchema = BaseItemFieldsSchema.extend({
  type: z.literal("login"),
  loginMethod: LoginMethodSchema.optional(),
  /** Optional UUID reference to a linked SSO provider account (e.g. a Gmail/Google login in this vault). */
  linkedAccountId: z.string().uuid().nullable().optional(),
  username: z.string().default(""),
  password: z.string().default(""),
  urls: z.array(z.string()).default([]),
  totp: z.string().optional(),
  passwordUpdatedAt: z.string().datetime().optional(),
});
export type LoginItem = z.infer<typeof LoginItemSchema>;

export const CardItemSchema = BaseItemFieldsSchema.extend({
  type: z.literal("card"),
  cardholderName: z.string().default(""),
  cardNumber: z.string().default(""),
  cvc: z.string().default(""),
  pin: z.string().default(""),
  expiryMonth: z.string().default(""),
  expiryYear: z.string().default(""),
  zipCode: z.string().default(""),
});
export type CardItem = z.infer<typeof CardItemSchema>;

export const NoteItemSchema = BaseItemFieldsSchema.extend({
  type: z.literal("note"),
  content: z.string().default(""),
});
export type NoteItem = z.infer<typeof NoteItemSchema>;

export const IdentityItemSchema = BaseItemFieldsSchema.extend({
  type: z.literal("identity"),
  fullName: z.string().default(""),
  email: z.string().default(""),
  phoneNumber: z.string().default(""),
  address1: z.string().default(""),
  address2: z.string().default(""),
  city: z.string().default(""),
  state: z.string().default(""),
  zipCode: z.string().default(""),
  country: z.string().default(""),
});
export type IdentityItem = z.infer<typeof IdentityItemSchema>;

export const WifiSecurityTypeSchema = z.enum(["WPA3", "WPA2", "WPA", "WEP", "OPEN"]);
export type WifiSecurityType = z.infer<typeof WifiSecurityTypeSchema>;

export const WifiItemSchema = BaseItemFieldsSchema.extend({
  type: z.literal("wifi"),
  ssid: z.string().default(""),
  password: z.string().default(""),
  securityType: WifiSecurityTypeSchema.default("WPA2"),
});
export type WifiItem = z.infer<typeof WifiItemSchema>;

export const LicenseItemSchema = BaseItemFieldsSchema.extend({
  type: z.literal("license"),
  softwareName: z.string().default(""),
  licenseKey: z.string().default(""),
  licensedTo: z.string().default(""),
  email: z.string().default(""),
  version: z.string().default(""),
  expiresAt: z.string().default(""),
});
export type LicenseItem = z.infer<typeof LicenseItemSchema>;

export const VaultItemSchema = z.discriminatedUnion("type", [
  LoginItemSchema,
  CardItemSchema,
  NoteItemSchema,
  IdentityItemSchema,
  WifiItemSchema,
  LicenseItemSchema,
]);
export type VaultItem = z.infer<typeof VaultItemSchema>;

export const FolderSchema = z.object({
  id: z.string().uuid(),
  vaultId: z.string().uuid(),
  parentId: z.string().uuid().nullable().default(null),
  name: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Folder = z.infer<typeof FolderSchema>;

export const TagSchema = z.object({
  id: z.string().uuid(),
  vaultId: z.string().uuid(),
  name: z.string().min(1),
  color: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Tag = z.infer<typeof TagSchema>;

export const VaultTypeSchema = z.enum(["personal", "shared"]);
export type VaultType = z.infer<typeof VaultTypeSchema>;

export const VaultMetadataSchema = z.object({
  id: z.string().uuid(),
  type: VaultTypeSchema,
  name: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type VaultMetadata = z.infer<typeof VaultMetadataSchema>;
