import type { CustomField, CustomFieldType, Folder, VaultItem } from "../schemas/items.js";
import {
  createIdGenerator,
  type ImportOptions,
  type ImportResult,
  type ImportWarning,
} from "./types.js";

interface BitwardenFolder {
  id?: string;
  name?: string;
}

interface BitwardenField {
  name?: string;
  value?: string | null;
  type?: number;
}

interface BitwardenUri {
  uri?: string | null;
}

interface BitwardenItem {
  id?: string;
  folderId?: string | null;
  type?: number;
  name?: string;
  notes?: string | null;
  favorite?: boolean;
  fields?: BitwardenField[];
  login?: {
    username?: string | null;
    password?: string | null;
    totp?: string | null;
    uris?: BitwardenUri[];
  };
  card?: {
    cardholderName?: string | null;
    number?: string | null;
    code?: string | null;
    expMonth?: string | null;
    expYear?: string | null;
  };
  identity?: {
    title?: string | null;
    firstName?: string | null;
    middleName?: string | null;
    lastName?: string | null;
    email?: string | null;
    phone?: string | null;
    address1?: string | null;
    address2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
}

interface BitwardenExport {
  encrypted?: boolean;
  folders?: BitwardenFolder[];
  items?: BitwardenItem[];
}

function mapBitwardenFieldType(typeNum: number | undefined): CustomFieldType {
  if (typeNum === 1) return "hidden";
  return "text";
}

export function parseBitwardenJson(jsonText: string, options: ImportOptions): ImportResult {
  const { vaultId } = options;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const generateId = createIdGenerator(options.generateId);

  let parsed: BitwardenExport;
  try {
    parsed = JSON.parse(jsonText) as BitwardenExport;
  } catch {
    throw new Error("Invalid Bitwarden JSON: unable to parse JSON");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid Bitwarden JSON: expected object");
  }
  if (parsed.encrypted === true) {
    throw new Error(
      "Encrypted Bitwarden exports are not supported; please export an unencrypted Bitwarden JSON",
    );
  }

  const warnings: ImportWarning[] = [];
  const folders: Folder[] = [];
  const folderIdMap = new Map<string, string>();

  for (const bwFolder of parsed.folders ?? []) {
    if (!bwFolder.name?.trim()) continue;
    const newFolderId = generateId();
    if (bwFolder.id) {
      folderIdMap.set(bwFolder.id, newFolderId);
    }
    folders.push({
      id: newFolderId,
      vaultId,
      parentId: null,
      name: bwFolder.name.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  const items: VaultItem[] = [];
  const bwItems = parsed.items ?? [];

  for (let idx = 0; idx < bwItems.length; idx++) {
    const bw = bwItems[idx];
    if (!bw) continue;

    const folderId = bw.folderId ? (folderIdMap.get(bw.folderId) ?? null) : null;
    const customFields: CustomField[] = (bw.fields ?? []).map((f) => ({
      id: generateId(),
      label: f.name ?? "Field",
      value: f.value ?? "",
      type: mapBitwardenFieldType(f.type),
    }));

    const base = {
      id: generateId(),
      vaultId,
      folderId,
      tagIds: [],
      name: bw.name ?? "Imported Item",
      favorite: Boolean(bw.favorite),
      note: bw.notes ?? "",
      customFields,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    switch (bw.type) {
      case 1: {
        const urls = (bw.login?.uris ?? [])
          .map((u) => u.uri?.trim() ?? "")
          .filter((u) => u.length > 0);
        const totp = bw.login?.totp?.trim();
        items.push({
          ...base,
          type: "login",
          username: bw.login?.username ?? "",
          password: bw.login?.password ?? "",
          urls,
          ...(totp ? { totp } : {}),
        });
        break;
      }
      case 2: {
        items.push({
          ...base,
          type: "note",
          content: bw.notes ?? "",
        });
        break;
      }
      case 3: {
        items.push({
          ...base,
          type: "card",
          cardholderName: bw.card?.cardholderName ?? "",
          cardNumber: bw.card?.number ?? "",
          cvc: bw.card?.code ?? "",
          pin: "",
          expiryMonth: (bw.card?.expMonth ?? "").padStart(2, "0").replace(/^00$/, ""),
          expiryYear: bw.card?.expYear ?? "",
          zipCode: "",
        });
        break;
      }
      case 4: {
        const fullName = [bw.identity?.firstName, bw.identity?.middleName, bw.identity?.lastName]
          .filter((p): p is string => Boolean(p && p.trim()))
          .join(" ");
        items.push({
          ...base,
          type: "identity",
          fullName,
          email: bw.identity?.email ?? "",
          phoneNumber: bw.identity?.phone ?? "",
          address1: bw.identity?.address1 ?? "",
          address2: bw.identity?.address2 ?? "",
          city: bw.identity?.city ?? "",
          state: bw.identity?.state ?? "",
          zipCode: bw.identity?.postalCode ?? "",
          country: bw.identity?.country ?? "",
        });
        break;
      }
      default: {
        warnings.push({
          row: idx + 1,
          field: "type",
          message: `Unsupported Bitwarden item type "${String(bw.type)}"; imported as note`,
        });
        items.push({
          ...base,
          type: "note",
          content: bw.notes ?? "",
        });
        break;
      }
    }
  }

  return {
    items,
    folders,
    tags: [],
    warnings,
    stats: {
      totalRows: bwItems.length,
      importedItems: items.length,
      createdFolders: folders.length,
      createdTags: 0,
      skippedRows: 0,
    },
  };
}
