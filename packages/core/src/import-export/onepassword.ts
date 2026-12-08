import { unzipSync } from "fflate";
import { bytesToUtf8 } from "../crypto/encoding.js";
import type { CustomField, Folder, Tag, VaultItem } from "../schemas/items.js";
import { parseCsvTable } from "./csv.js";
import {
  createIdGenerator,
  type ImportOptions,
  type ImportResult,
  type ImportWarning,
} from "./types.js";

/**
 * Parses 1Password CSV exports.
 * Supports standard headers like: Title,Url,Username,Password,OTPAuth,Favorite,Tags,Notes,Type
 */
export function parseOnePasswordCsv(csvText: string, options: ImportOptions): ImportResult {
  const { vaultId } = options;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const generateId = createIdGenerator(options.generateId);

  const table = parseCsvTable(csvText);
  const warnings: ImportWarning[] = [];

  if (table.headers.length === 0) {
    return {
      items: [],
      folders: [],
      tags: [],
      warnings,
      stats: { totalRows: 0, importedItems: 0, createdFolders: 0, createdTags: 0, skippedRows: 0 },
    };
  }

  const getCol = (rec: Record<string, string>, ...names: string[]): string => {
    for (const name of names) {
      for (const [k, v] of Object.entries(rec)) {
        if (k.toLowerCase() === name.toLowerCase()) return v;
      }
    }
    return "";
  };

  const tagMap = new Map<string, Tag>();
  const tags: Tag[] = [];
  const items: VaultItem[] = [];

  const ensureTag = (name: string): Tag => {
    const clean = name.trim();
    const existing = tagMap.get(clean.toLowerCase());
    if (existing) return existing;
    const tag: Tag = {
      id: generateId(),
      vaultId,
      name: clean,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tagMap.set(clean.toLowerCase(), tag);
    tags.push(tag);
    return tag;
  };

  for (const row of table.rows) {
    const title = getCol(row.record, "Title", "Name").trim();
    const url = getCol(row.record, "Url", "URL", "Website").trim();
    const username = getCol(row.record, "Username");
    const password = getCol(row.record, "Password");
    const totp = getCol(row.record, "OTPAuth", "TOTP").trim();
    const notes = getCol(row.record, "Notes", "Note");
    const typeRaw = getCol(row.record, "Type").trim().toLowerCase();
    const favRaw = getCol(row.record, "Favorite").trim().toLowerCase();
    const tagsRaw = getCol(row.record, "Tags");

    const tagIds: string[] = [];
    if (tagsRaw.trim()) {
      for (const part of tagsRaw.split(/[,;]+/)) {
        if (part.trim()) {
          tagIds.push(ensureTag(part).id);
        }
      }
    }

    const base = {
      id: generateId(),
      vaultId,
      folderId: null,
      tagIds,
      name: title || url || username || "1Password Item",
      favorite: favRaw === "true" || favRaw === "1" || favRaw === "yes",
      note: notes,
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (typeRaw === "secure note" || typeRaw === "note") {
      items.push({
        ...base,
        type: "note",
        content: notes,
      });
    } else {
      items.push({
        ...base,
        type: "login",
        username,
        password,
        urls: url ? [url] : [],
        ...(totp ? { totp } : {}),
      });
    }
  }

  return {
    items,
    folders: [],
    tags,
    warnings,
    stats: {
      totalRows: table.rows.length,
      importedItems: items.length,
      createdFolders: 0,
      createdTags: tags.length,
      skippedRows: 0,
    },
  };
}

interface OnePuxField {
  title?: string;
  id?: string;
  value?: {
    string?: string;
    concealed?: string;
    url?: string;
    totp?: string;
    email?: { email_address?: string };
    phone?: string;
    date?: number;
    monthYear?: number;
    address?: {
      street?: string;
      city?: string;
      state?: string;
      zip?: string;
      country?: string;
    };
  };
}

interface OnePuxItem {
  uuid?: string;
  favIndex?: number;
  categoryUuid?: string;
  overview?: {
    title?: string;
    url?: string;
    urls?: Array<{ url?: string }>;
    tags?: string[];
  };
  details?: {
    notesPlain?: string;
    loginFields?: Array<{
      designation?: string;
      name?: string;
      value?: string;
    }>;
    sections?: Array<{
      title?: string;
      fields?: OnePuxField[];
    }>;
  };
}

interface OnePuxData {
  accounts?: Array<{
    vaults?: Array<{
      attrs?: { name?: string };
      items?: OnePuxItem[];
    }>;
  }>;
}

/**
 * Parses 1Password `.1pux` zip archives using `fflate`.
 */
export function parseOnePassword1pux(
  archiveBytes: Uint8Array,
  options: ImportOptions,
): ImportResult {
  const { vaultId } = options;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const generateId = createIdGenerator(options.generateId);

  const files = unzipSync(archiveBytes);
  const exportDataBytes = files["export.data"];
  if (!exportDataBytes) {
    throw new Error("Invalid .1pux archive: missing export.data");
  }

  let data: OnePuxData;
  try {
    data = JSON.parse(bytesToUtf8(exportDataBytes)) as OnePuxData;
  } catch {
    throw new Error("Invalid .1pux archive: malformed export.data JSON");
  }

  const warnings: ImportWarning[] = [];
  const folders: Folder[] = [];
  const tags: Tag[] = [];
  const tagMap = new Map<string, Tag>();
  const items: VaultItem[] = [];
  let totalRows = 0;

  const ensureTag = (name: string): Tag => {
    const clean = name.trim();
    const existing = tagMap.get(clean.toLowerCase());
    if (existing) return existing;
    const tag: Tag = {
      id: generateId(),
      vaultId,
      name: clean,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tagMap.set(clean.toLowerCase(), tag);
    tags.push(tag);
    return tag;
  };

  for (const account of data.accounts ?? []) {
    for (const vault of account.vaults ?? []) {
      let folderId: string | null = null;
      const vaultName = vault.attrs?.name?.trim();
      if (vaultName) {
        const folder: Folder = {
          id: generateId(),
          vaultId,
          parentId: null,
          name: vaultName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        folders.push(folder);
        folderId = folder.id;
      }

      for (const rawItem of vault.items ?? []) {
        totalRows++;
        const tagIds = (rawItem.overview?.tags ?? [])
          .filter((t) => t.trim().length > 0)
          .map((t) => ensureTag(t).id);

        const customFields: CustomField[] = [];
        let totp: string | undefined;

        for (const section of rawItem.details?.sections ?? []) {
          for (const field of section.fields ?? []) {
            const label = field.title ?? field.id ?? "Field";
            if (field.value?.totp) {
              totp = field.value.totp;
            } else if (field.value?.concealed !== undefined) {
              customFields.push({
                id: generateId(),
                label,
                value: field.value.concealed,
                type: "hidden",
              });
            } else if (field.value?.url !== undefined) {
              customFields.push({
                id: generateId(),
                label,
                value: field.value.url,
                type: "url",
              });
            } else if (field.value?.string !== undefined) {
              customFields.push({
                id: generateId(),
                label,
                value: field.value.string,
                type: "text",
              });
            }
          }
        }

        const base = {
          id: generateId(),
          vaultId,
          folderId,
          tagIds,
          name: rawItem.overview?.title ?? "1Password Item",
          favorite: (rawItem.favIndex ?? 0) > 0,
          note: rawItem.details?.notesPlain ?? "",
          customFields,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        const cat = rawItem.categoryUuid ?? "001";
        if (cat === "003") {
          items.push({
            ...base,
            type: "note",
            content: rawItem.details?.notesPlain ?? "",
          });
        } else if (cat === "002") {
          const allFields = (rawItem.details?.sections ?? []).flatMap((s) => s.fields ?? []);
          const findVal = (key: string): string => {
            const f = allFields.find(
              (entry) =>
                entry.id?.toLowerCase() === key || entry.title?.toLowerCase().includes(key),
            );
            return f?.value?.string ?? f?.value?.concealed ?? "";
          };
          const expiryNum = allFields.find((f) => f.value?.monthYear !== undefined)?.value
            ?.monthYear;
          const expiryStr = expiryNum ? String(expiryNum) : "";
          const expiryYear = expiryStr.length === 6 ? expiryStr.slice(0, 4) : "";
          const expiryMonth = expiryStr.length === 6 ? expiryStr.slice(4, 6) : "";

          items.push({
            ...base,
            type: "card",
            cardholderName: findVal("cardholder"),
            cardNumber: findVal("ccnum") || findVal("number"),
            cvc: findVal("cvv") || findVal("verification"),
            pin: findVal("pin"),
            expiryMonth,
            expiryYear,
            zipCode: "",
          });
        } else {
          const loginFields = rawItem.details?.loginFields ?? [];
          const username = loginFields.find((f) => f.designation === "username")?.value ?? "";
          const password = loginFields.find((f) => f.designation === "password")?.value ?? "";
          const urlsSet = new Set<string>();
          if (rawItem.overview?.url?.trim()) urlsSet.add(rawItem.overview.url.trim());
          for (const u of rawItem.overview?.urls ?? []) {
            if (u.url?.trim()) urlsSet.add(u.url.trim());
          }
          items.push({
            ...base,
            type: "login",
            username,
            password,
            urls: Array.from(urlsSet),
            ...(totp ? { totp } : {}),
          });
        }
      }
    }
  }

  return {
    items,
    folders,
    tags,
    warnings,
    stats: {
      totalRows,
      importedItems: items.length,
      createdFolders: folders.length,
      createdTags: tags.length,
      skippedRows: 0,
    },
  };
}
