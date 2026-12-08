import type { CustomField, CustomFieldType, Folder, VaultItem } from "../schemas/items.js";
import { parseCsvTable } from "./csv.js";
import {
  createIdGenerator,
  type ImportOptions,
  type ImportResult,
  type ImportWarning,
} from "./types.js";

export const NORDPASS_COLUMNS = [
  "name",
  "url",
  "additional_urls",
  "username",
  "password",
  "note",
  "cardholdername",
  "cardnumber",
  "cvc",
  "pin",
  "expirydate",
  "zipcode",
  "folder",
  "shared_folder",
  "full_name",
  "phone_number",
  "email",
  "address1",
  "address2",
  "city",
  "country",
  "state",
  "type",
  "custom_fields",
  "apps",
  "totp",
] as const;

interface RawNordPassCustomField {
  type?: unknown;
  label?: unknown;
  value?: unknown;
  isDisabled?: unknown;
}

function mapCustomFieldType(rawType: unknown): CustomFieldType {
  if (typeof rawType !== "string") return "text";
  const lower = rawType.trim().toLowerCase();
  if (lower === "hidden" || lower === "password" || lower === "secret") return "hidden";
  if (lower === "url" || lower === "uri") return "url";
  if (lower === "date") return "date";
  return "text";
}

function parseExpiryDate(raw: string): { month: string; year: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { month: "", year: "" };

  const match = trimmed.match(/^(\d{1,2})\s*[/-]\s*(\d{2,4})$/);
  if (!match) {
    return { month: "", year: "" };
  }
  const monthRaw = match[1] ?? "";
  const yearRaw = match[2] ?? "";
  const month = monthRaw.padStart(2, "0");
  const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
  return { month, year };
}

function parseUrls(primaryUrl: string, additionalUrls: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushUrl = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  };

  pushUrl(primaryUrl);
  if (additionalUrls.trim().length > 0) {
    for (const part of additionalUrls.split(/[\n,;]+/)) {
      pushUrl(part);
    }
  }

  return result;
}

function normalizeFolderPath(rawPath: string): string {
  return rawPath
    .normalize("NFC")
    .split("/")
    .map((segment) => segment.trim().normalize("NFC"))
    .filter((segment) => segment.length > 0)
    .join("/");
}

function buildLowerRecord(record: Record<string, string>): Record<string, string> {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    lower[k.toLowerCase()] = v;
  }
  return lower;
}

/**
 * First-class parser for NordPass 26-column CSV exports.
 */
export function parseNordPassCsv(csvText: string, options: ImportOptions): ImportResult {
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

  const headerSet = new Set(table.headers.map((h) => h.toLowerCase()));
  const missingCols = NORDPASS_COLUMNS.filter((col) => !headerSet.has(col));
  if (missingCols.length > 0) {
    throw new Error(
      `Invalid NordPass CSV header: missing expected columns (${missingCols.join(", ")})`,
    );
  }

  // Folder path -> Folder object
  const folderByPath = new Map<string, Folder>();
  const folders: Folder[] = [];

  const ensureFolderPath = (rawPath: string): Folder | null => {
    const normalized = normalizeFolderPath(rawPath);
    if (!normalized) return null;

    const existing = folderByPath.get(normalized);
    if (existing) return existing;

    const segments = normalized.split("/");
    let parentId: string | null = null;
    let currentPath = "";
    let lastFolder: Folder | null = null;

    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let folder = folderByPath.get(currentPath);
      if (!folder) {
        folder = {
          id: generateId(),
          vaultId,
          parentId,
          name: seg,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        folderByPath.set(currentPath, folder);
        folders.push(folder);
      }
      parentId = folder.id;
      lastFolder = folder;
    }

    return lastFolder;
  };

  // Pass 1: Process standalone type=folder rows first so referenced folders match cleanly
  const itemRows: Array<{ rowNumber: number; record: Record<string, string> }> = [];
  for (const row of table.rows) {
    const lowerRec = buildLowerRecord(row.record);
    const rawType = (lowerRec["type"] ?? "").trim().toLowerCase();
    if (rawType === "folder") {
      const folderName =
        (lowerRec["name"] ?? "").trim() ||
        (lowerRec["folder"] ?? "").trim() ||
        (lowerRec["shared_folder"] ?? "").trim();
      if (folderName) {
        ensureFolderPath(folderName);
      } else {
        warnings.push({
          row: row.rowNumber,
          field: "name",
          message: "Skipped standalone folder row with empty name",
        });
      }
    } else {
      itemRows.push({ rowNumber: row.rowNumber, record: lowerRec });
    }
  }

  // Pass 2: Process all item rows
  const items: VaultItem[] = [];
  let skippedRows = 0;

  for (const row of itemRows) {
    const rec = row.record;
    const rawType = (rec["type"] ?? "").trim().toLowerCase();
    const rawFolder = (rec["folder"] ?? "").trim() || (rec["shared_folder"] ?? "").trim();
    const folder = rawFolder ? ensureFolderPath(rawFolder) : null;
    const folderId = folder?.id ?? null;

    let noteText = rec["note"] ?? "";
    const customFields: CustomField[] = [];

    const rawCustomFields = (rec["custom_fields"] ?? "").trim();
    if (rawCustomFields.length > 0) {
      try {
        const parsedJson: unknown = JSON.parse(rawCustomFields);
        if (Array.isArray(parsedJson)) {
          for (const entry of parsedJson as RawNordPassCustomField[]) {
            if (entry && typeof entry === "object") {
              customFields.push({
                id: generateId(),
                label: typeof entry.label === "string" ? entry.label : "Custom",
                value:
                  entry.value === undefined || entry.value === null
                    ? ""
                    : typeof entry.value === "string"
                      ? entry.value
                      : String(entry.value),
                type: mapCustomFieldType(entry.type),
                ...(typeof entry.isDisabled === "boolean" ? { isDisabled: entry.isDisabled } : {}),
              });
            }
          }
        } else {
          warnings.push({
            row: row.rowNumber,
            field: "custom_fields",
            message: "custom_fields was valid JSON but not an array; preserved in note",
          });
          noteText = noteText
            ? `${noteText}\n\n[Raw Custom Fields]: ${rawCustomFields}`
            : `[Raw Custom Fields]: ${rawCustomFields}`;
        }
      } catch {
        warnings.push({
          row: row.rowNumber,
          field: "custom_fields",
          message: "Malformed JSON in custom_fields; preserved raw value in note",
        });
        noteText = noteText
          ? `${noteText}\n\n[Raw Custom Fields]: ${rawCustomFields}`
          : `[Raw Custom Fields]: ${rawCustomFields}`;
      }
    }

    const rawApps = (rec["apps"] ?? "").trim();
    if (rawApps.length > 0) {
      customFields.push({
        id: generateId(),
        label: "Apps",
        value: rawApps,
        type: "text",
      });
    }

    const base = {
      id: generateId(),
      vaultId,
      folderId,
      tagIds: [],
      name: rec["name"] ?? "",
      favorite: false,
      note: noteText,
      customFields,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (rawType === "credit_card" || rawType === "credit card" || rawType === "card") {
      const { month, year } = parseExpiryDate(rec["expirydate"] ?? "");
      if ((rec["expirydate"] ?? "").trim() && !month) {
        warnings.push({
          row: row.rowNumber,
          field: "expirydate",
          message: `Unrecognized card expiry format "${rec["expirydate"] ?? ""}"`,
        });
      }
      items.push({
        ...base,
        type: "card",
        name: base.name || "Imported Card",
        cardholderName: rec["cardholdername"] ?? "",
        cardNumber: rec["cardnumber"] ?? "",
        cvc: rec["cvc"] ?? "",
        pin: rec["pin"] ?? "",
        expiryMonth: month,
        expiryYear: year,
        zipCode: rec["zipcode"] ?? "",
      });
    } else if (rawType === "identity") {
      items.push({
        ...base,
        type: "identity",
        name: base.name || rec["full_name"] || "Imported Identity",
        fullName: rec["full_name"] ?? "",
        email: rec["email"] ?? "",
        phoneNumber: rec["phone_number"] ?? "",
        address1: rec["address1"] ?? "",
        address2: rec["address2"] ?? "",
        city: rec["city"] ?? "",
        state: rec["state"] ?? "",
        zipCode: rec["zipcode"] ?? "",
        country: rec["country"] ?? "",
      });
    } else if (rawType === "note" || rawType === "secure_note" || rawType === "secure note") {
      items.push({
        ...base,
        type: "note",
        name: base.name || "Imported Note",
        content: noteText,
      });
    } else if (rawType === "password" || rawType === "login" || rawType === "") {
      const urls = parseUrls(rec["url"] ?? "", rec["additional_urls"] ?? "");
      const totpRaw = (rec["totp"] ?? "").trim();
      items.push({
        ...base,
        type: "login",
        name: base.name || urls[0] || rec["username"] || "Imported Login",
        username: rec["username"] ?? "",
        password: rec["password"] ?? "",
        urls,
        ...(totpRaw.length > 0 ? { totp: totpRaw } : {}),
      });
    } else {
      warnings.push({
        row: row.rowNumber,
        field: "type",
        message: `Unknown NordPass row type "${rec["type"] ?? ""}"; imported as note`,
      });
      if (
        !base.name &&
        !noteText &&
        !(rec["username"] ?? "") &&
        !(rec["password"] ?? "") &&
        !(rec["cardnumber"] ?? "")
      ) {
        skippedRows++;
        continue;
      }
      items.push({
        ...base,
        type: "note",
        name: base.name || "Imported Item",
        content: noteText,
      });
    }
  }

  return {
    items,
    folders,
    tags: [],
    warnings,
    stats: {
      totalRows: table.rows.length,
      importedItems: items.length,
      createdFolders: folders.length,
      createdTags: 0,
      skippedRows,
    },
  };
}
