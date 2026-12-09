import type { Folder, ItemType, Tag, VaultItem } from "@vaultkey/core";

export type VaultNavFilter =
  | { kind: "all" }
  | { kind: "favorites" }
  | { kind: "trash" }
  | { kind: "type"; itemType: ItemType }
  | { kind: "folder"; folderId: string }
  | { kind: "tag"; tagId: string };

export type VaultSortField = "name" | "updatedAt" | "createdAt";
export type VaultSortDirection = "asc" | "desc";

export type VaultSectionTab = "vault" | "generator" | "watchtower" | "importExport" | "settings";

export interface DecryptedItemEntry {
  item: VaultItem;
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export interface DecryptedFolderEntry {
  folder: Folder;
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export interface DecryptedTagEntry {
  tag: Tag;
  revision: number;
  syncSeq: number;
  deletedAt: string | null;
}

export function getPrimarySecret(item: VaultItem): { field: string; value: string } | null {
  switch (item.type) {
    case "login":
      return item.password ? { field: "Password", value: item.password } : null;
    case "card":
      return item.cardNumber ? { field: "Card number", value: item.cardNumber } : null;
    case "note":
      return item.content ? { field: "Note", value: item.content } : null;
    case "identity":
      return item.email
        ? { field: "Email", value: item.email }
        : item.phoneNumber
          ? { field: "Phone", value: item.phoneNumber }
          : null;
    case "wifi":
      return item.password ? { field: "Wi-Fi password", value: item.password } : null;
    case "license":
      return item.licenseKey ? { field: "License key", value: item.licenseKey } : null;
  }
}

export function extractPublicDomain(urlString: string | undefined): string | null {
  if (!urlString) return null;
  const trimmed = urlString.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".local") ||
      !host.includes(".") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.includes(":")
    ) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

export function extractPrimaryDomain(item: VaultItem): string | null {
  if (item.type === "login") {
    for (const url of item.urls) {
      const domain = extractPublicDomain(url);
      if (domain) return domain;
    }
  }
  for (const field of item.customFields) {
    if (field.type === "url") {
      const domain = extractPublicDomain(field.value);
      if (domain) return domain;
    }
  }
  return null;
}

export function formatDisplayDomain(domain: string | null | undefined): string | null {
  if (!domain) return null;
  return domain.replace(/^www\./i, "");
}

export function buildPublicFaviconCandidates(domain: string): string[] {
  const normalized = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  if (!normalized) return [];
  const encoded = encodeURIComponent(normalized);
  return [
    `https://www.google.com/s2/favicons?domain=${encoded}&sz=64`,
    `https://icons.duckduckgo.com/ip3/${encoded}.ico`,
  ];
}

export function isSafeExternalUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function itemMatchesSearch(item: VaultItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const haystacks: string[] = [item.name, item.note];
  for (const cf of item.customFields) {
    haystacks.push(cf.label, cf.value);
  }
  for (const img of item.images ?? []) {
    if (img.caption) haystacks.push(img.caption);
  }

  switch (item.type) {
    case "login":
      haystacks.push(item.username, ...item.urls);
      break;
    case "card":
      haystacks.push(item.cardholderName);
      break;
    case "note":
      haystacks.push(item.content);
      break;
    case "identity":
      haystacks.push(
        item.fullName,
        item.email,
        item.phoneNumber,
        item.address1,
        item.city,
        item.country,
      );
      break;
    case "wifi":
      haystacks.push(item.ssid);
      break;
    case "license":
      haystacks.push(item.softwareName, item.licensedTo, item.email);
      break;
  }

  return haystacks.some((h) => h.toLowerCase().includes(q));
}
