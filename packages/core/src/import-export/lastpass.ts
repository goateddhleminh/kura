import type { Folder, VaultItem } from "../schemas/items.js";
import { parseCsvTable } from "./csv.js";
import {
  createIdGenerator,
  type ImportOptions,
  type ImportResult,
  type ImportWarning,
} from "./types.js";

/**
 * Parses LastPass CSV exports:
 * Standard columns: url,username,password,totp,extra,name,grouping,fav
 * (Also supports older exports without `totp`.)
 */
export function parseLastPassCsv(csvText: string, options: ImportOptions): ImportResult {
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
  if (!headerSet.has("url") || !headerSet.has("username") || !headerSet.has("password")) {
    throw new Error("Invalid LastPass CSV header: expected url, username, password columns");
  }

  const getCol = (rec: Record<string, string>, col: string): string => {
    for (const [k, v] of Object.entries(rec)) {
      if (k.toLowerCase() === col) return v;
    }
    return "";
  };

  const folderByPath = new Map<string, Folder>();
  const folders: Folder[] = [];

  const ensureFolder = (grouping: string): Folder | null => {
    const normalized = grouping
      .split(/[\\/]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .join("/");
    if (!normalized) return null;

    const existing = folderByPath.get(normalized);
    if (existing) return existing;

    const parts = normalized.split("/");
    let parentId: string | null = null;
    let currentPath = "";
    let last: Folder | null = null;
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let f = folderByPath.get(currentPath);
      if (!f) {
        f = {
          id: generateId(),
          vaultId,
          parentId,
          name: part,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        folderByPath.set(currentPath, f);
        folders.push(f);
      }
      parentId = f.id;
      last = f;
    }
    return last;
  };

  const items: VaultItem[] = [];

  for (const row of table.rows) {
    const url = getCol(row.record, "url").trim();
    const username = getCol(row.record, "username");
    const password = getCol(row.record, "password");
    const totp = getCol(row.record, "totp").trim();
    const extra = getCol(row.record, "extra");
    const name = getCol(row.record, "name").trim();
    const grouping = getCol(row.record, "grouping").trim();
    const fav = getCol(row.record, "fav").trim();

    const folder = grouping ? ensureFolder(grouping) : null;
    const base = {
      id: generateId(),
      vaultId,
      folderId: folder?.id ?? null,
      tagIds: [],
      name: name || url || username || "LastPass Item",
      favorite: fav === "1" || fav.toLowerCase() === "true",
      note: extra,
      customFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (url.toLowerCase() === "http://sn") {
      items.push({
        ...base,
        type: "note",
        content: extra,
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
    folders,
    tags: [],
    warnings,
    stats: {
      totalRows: table.rows.length,
      importedItems: items.length,
      createdFolders: folders.length,
      createdTags: 0,
      skippedRows: 0,
    },
  };
}
