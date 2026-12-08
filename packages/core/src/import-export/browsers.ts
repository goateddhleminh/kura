import type { VaultItem } from "../schemas/items.js";
import { parseCsvTable } from "./csv.js";
import {
  createIdGenerator,
  type ImportOptions,
  type ImportResult,
  type ImportWarning,
} from "./types.js";

function hostnameOrFallback(urlStr: string, fallback: string): string {
  const trimmed = urlStr.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname || trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * Parses Chrome / Edge password CSV exports:
 * Standard columns: name,url,username,password[,note]
 */
export function parseChromeEdgeCsv(csvText: string, options: ImportOptions): ImportResult {
  const { vaultId } = options;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const generateId = createIdGenerator(options.generateId);

  const table = parseCsvTable(csvText);
  const warnings: ImportWarning[] = [];
  const items: VaultItem[] = [];

  if (table.headers.length === 0) {
    return {
      items: [],
      folders: [],
      tags: [],
      warnings,
      stats: { totalRows: 0, importedItems: 0, createdFolders: 0, createdTags: 0, skippedRows: 0 },
    };
  }

  const lowerHeaders = new Set(table.headers.map((h) => h.toLowerCase()));
  if (!lowerHeaders.has("url") || !lowerHeaders.has("username") || !lowerHeaders.has("password")) {
    throw new Error("Invalid Chrome/Edge CSV header: expected url, username, password columns");
  }

  // Case-insensitive field lookup
  const getCol = (rec: Record<string, string>, col: string): string => {
    for (const [k, v] of Object.entries(rec)) {
      if (k.toLowerCase() === col) return v;
    }
    return "";
  };

  for (const row of table.rows) {
    const url = getCol(row.record, "url").trim();
    const username = getCol(row.record, "username");
    const password = getCol(row.record, "password");
    const rawName = getCol(row.record, "name").trim();
    const note = getCol(row.record, "note");

    items.push({
      id: generateId(),
      vaultId,
      folderId: null,
      tagIds: [],
      type: "login",
      name: rawName || hostnameOrFallback(url, username || "Imported Login"),
      username,
      password,
      urls: url ? [url] : [],
      note,
      favorite: false,
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return {
    items,
    folders: [],
    tags: [],
    warnings,
    stats: {
      totalRows: table.rows.length,
      importedItems: items.length,
      createdFolders: 0,
      createdTags: 0,
      skippedRows: 0,
    },
  };
}

/**
 * Parses Firefox Lockwise password CSV exports:
 * Columns: url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged
 */
export function parseFirefoxCsv(csvText: string, options: ImportOptions): ImportResult {
  const { vaultId } = options;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const generateId = createIdGenerator(options.generateId);

  const table = parseCsvTable(csvText);
  const warnings: ImportWarning[] = [];
  const items: VaultItem[] = [];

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
  if (!headerSet.has("url") || !headerSet.has("username") || !headerSet.has("password")) {
    throw new Error("Invalid Firefox CSV header: expected url, username, password columns");
  }

  const getCol = (rec: Record<string, string>, col: string): string => {
    for (const [k, v] of Object.entries(rec)) {
      if (k.toLowerCase() === col) return v;
    }
    return "";
  };

  for (const row of table.rows) {
    const url = getCol(row.record, "url").trim();
    const username = getCol(row.record, "username");
    const password = getCol(row.record, "password");
    const httpRealm = getCol(row.record, "httprealm").trim();
    const formActionOrigin = getCol(row.record, "formactionorigin").trim();
    const timeCreatedRaw = Number.parseInt(getCol(row.record, "timecreated"), 10);
    const timeChangedRaw = Number.parseInt(getCol(row.record, "timepasswordchanged"), 10);

    // Skip Firefox synthetic Sync metadata entries if present
    if (url.startsWith("chrome://FirefoxAccounts")) {
      continue;
    }

    const createdAt =
      Number.isFinite(timeCreatedRaw) && timeCreatedRaw > 0
        ? new Date(timeCreatedRaw).toISOString()
        : nowIso;
    const passwordUpdatedAt =
      Number.isFinite(timeChangedRaw) && timeChangedRaw > 0
        ? new Date(timeChangedRaw).toISOString()
        : undefined;

    const urls: string[] = [];
    if (url) urls.push(url);
    if (formActionOrigin && formActionOrigin !== url) urls.push(formActionOrigin);

    const customFields = httpRealm
      ? [{ id: generateId(), label: "HTTP Realm", value: httpRealm, type: "text" as const }]
      : [];

    items.push({
      id: generateId(),
      vaultId,
      folderId: null,
      tagIds: [],
      type: "login",
      name: hostnameOrFallback(url, username || "Firefox Login"),
      username,
      password,
      urls,
      ...(passwordUpdatedAt ? { passwordUpdatedAt } : {}),
      note: "",
      favorite: false,
      customFields,
      createdAt,
      updatedAt: passwordUpdatedAt ?? createdAt,
    });
  }

  return {
    items,
    folders: [],
    tags: [],
    warnings,
    stats: {
      totalRows: table.rows.length,
      importedItems: items.length,
      createdFolders: 0,
      createdTags: 0,
      skippedRows: table.rows.length - items.length,
    },
  };
}
