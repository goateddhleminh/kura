import type { Folder, Tag, VaultItem } from "../schemas/items.js";

export interface ImportWarning {
  row?: number;
  field?: string;
  message: string;
}

export interface ImportStats {
  totalRows: number;
  importedItems: number;
  createdFolders: number;
  createdTags: number;
  skippedRows: number;
}

export interface ImportResult {
  items: VaultItem[];
  folders: Folder[];
  tags: Tag[];
  warnings: ImportWarning[];
  stats: ImportStats;
}

export interface ImportOptions {
  vaultId: string;
  nowIso?: string;
  generateId?: () => string;
}

export function createIdGenerator(custom?: () => string): () => string {
  return custom ?? (() => globalThis.crypto.randomUUID());
}
