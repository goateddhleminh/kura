import { z } from "zod";
import { AAD_EXPORT, decryptJsonEnvelope, encryptJsonEnvelope } from "../crypto/aead.js";
import { fromBase64Url, toBase64Url, zeroize } from "../crypto/encoding.js";
import { deriveExportKey, validateKdfParams } from "../crypto/kdf.js";
import { generateSalt } from "../crypto/vault-keys.js";
import {
  DEFAULT_KDF_PARAMS,
  EncryptedEnvelopeSchema,
  KdfParamsSchema,
  type EncryptedEnvelope,
  type KdfParams,
} from "../schemas/crypto.js";
import {
  FolderSchema,
  TagSchema,
  VaultItemSchema,
  type Folder,
  type VaultItem,
} from "../schemas/items.js";
import { serializeCsv, type CsvSerializeOptions } from "./csv.js";

export const VaultKeyExportFileSchema = z.object({
  format: z.literal("vaultkey-export"),
  v: z.literal(1),
  exportedAt: z.string().datetime(),
  kdf: KdfParamsSchema.extend({
    salt: z.string().min(1),
  }),
  envelope: EncryptedEnvelopeSchema,
});
export type VaultKeyExportFile = z.infer<typeof VaultKeyExportFileSchema>;

export const VaultKeyExportDecryptedDataSchema = z.object({
  items: z.array(VaultItemSchema),
  folders: z.array(FolderSchema).default([]),
  tags: z.array(TagSchema).default([]),
});
export type VaultKeyExportDecryptedData = z.infer<typeof VaultKeyExportDecryptedDataSchema>;

/**
 * Exports vault items, folders, and tags into an Argon2id + XChaCha20-Poly1305
 * password-protected `.vaultkey.json` payload with AAD `"vaultkey:export:v1"`.
 */
export async function exportEncryptedVaultJson(
  data: VaultKeyExportDecryptedData,
  exportPassword: string,
  options?: { kdfParams?: KdfParams; exportedAt?: string },
): Promise<VaultKeyExportFile> {
  if (exportPassword.length === 0) {
    throw new Error("Export password must not be empty");
  }
  const kdfParams = validateKdfParams(options?.kdfParams ?? DEFAULT_KDF_PARAMS);
  const salt = generateSalt();
  const key = await deriveExportKey(exportPassword, salt, kdfParams);

  try {
    const validatedData = VaultKeyExportDecryptedDataSchema.parse(data);
    const envelope: EncryptedEnvelope = await encryptJsonEnvelope(
      validatedData,
      key,
      AAD_EXPORT,
      "xchacha20poly1305",
    );

    return {
      format: "vaultkey-export",
      v: 1,
      exportedAt: options?.exportedAt ?? new Date().toISOString(),
      kdf: {
        ...kdfParams,
        salt: toBase64Url(salt),
      },
      envelope,
    };
  } finally {
    zeroize(key);
  }
}

/**
 * Decrypts and validates a `.vaultkey.json` export file.
 */
export async function importEncryptedVaultJson(
  exportInput: string | VaultKeyExportFile,
  exportPassword: string,
): Promise<VaultKeyExportDecryptedData> {
  const rawObj: unknown = typeof exportInput === "string" ? JSON.parse(exportInput) : exportInput;
  const parsed = VaultKeyExportFileSchema.parse(rawObj);
  const salt = fromBase64Url(parsed.kdf.salt);
  const kdfParams: KdfParams = {
    algorithm: parsed.kdf.algorithm,
    memoryKiB: parsed.kdf.memoryKiB,
    iterations: parsed.kdf.iterations,
    parallelism: parsed.kdf.parallelism,
  };

  const key = await deriveExportKey(exportPassword, salt, kdfParams);
  try {
    const decrypted = await decryptJsonEnvelope<unknown>(parsed.envelope, key, AAD_EXPORT);
    return VaultKeyExportDecryptedDataSchema.parse(decrypted);
  } finally {
    zeroize(key);
  }
}

export const PLAIN_CSV_EXPORT_HEADERS = [
  "type",
  "name",
  "folder",
  "username",
  "password",
  "urls",
  "totp",
  "note",
  "favorite",
  "custom_fields",
] as const;

/**
 * Exports decrypted items into RFC 4180 plain CSV with formula-injection neutralization enabled by default.
 */
export function exportItemsToPlainCsv(
  items: readonly VaultItem[],
  folders: readonly Folder[] = [],
  options?: CsvSerializeOptions,
): string {
  const folderMap = new Map<string, Folder>();
  for (const f of folders) {
    folderMap.set(f.id, f);
  }

  const resolveFolderPath = (folderId: string | null): string => {
    if (!folderId) return "";
    const parts: string[] = [];
    const seen = new Set<string>();
    let current: Folder | undefined = folderMap.get(folderId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      parts.unshift(current.name);
      current = current.parentId ? folderMap.get(current.parentId) : undefined;
    }
    return parts.join("/");
  };

  const rows: string[][] = items.map((item) => {
    const folderPath = resolveFolderPath(item.folderId);
    const customFieldsJson = item.customFields.length > 0 ? JSON.stringify(item.customFields) : "";

    let username = "";
    let password = "";
    let urls = "";
    let totp = "";
    let note = item.note;

    switch (item.type) {
      case "login":
        username = item.username;
        password = item.password;
        urls = item.urls.join(";");
        totp = item.totp ?? "";
        break;
      case "card":
        username = item.cardholderName;
        password = item.cardNumber;
        note = [
          `CVC: ${item.cvc}`,
          `PIN: ${item.pin}`,
          `Expiry: ${item.expiryMonth}/${item.expiryYear}`,
          `Zip: ${item.zipCode}`,
          item.note,
        ]
          .filter(Boolean)
          .join("\n");
        break;
      case "note":
        note = item.content || item.note;
        break;
      case "identity":
        username = item.fullName;
        urls = item.email;
        note = [
          item.phoneNumber,
          item.address1,
          item.address2,
          item.city,
          item.state,
          item.zipCode,
          item.country,
          item.note,
        ]
          .filter(Boolean)
          .join("\n");
        break;
      case "wifi":
        username = item.ssid;
        password = item.password;
        note = [`Security: ${item.securityType}`, item.note].filter(Boolean).join("\n");
        break;
      case "license":
        username = item.licensedTo || item.email;
        password = item.licenseKey;
        note = [`Software: ${item.softwareName}`, `Version: ${item.version}`, item.note]
          .filter(Boolean)
          .join("\n");
        break;
    }

    return [
      item.type,
      item.name,
      folderPath,
      username,
      password,
      urls,
      totp,
      note,
      item.favorite ? "1" : "0",
      customFieldsJson,
    ];
  });

  return serializeCsv(PLAIN_CSV_EXPORT_HEADERS, rows, options);
}
