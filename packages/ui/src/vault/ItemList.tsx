import { LayoutGroup, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpDown,
  Folder as FolderIcon,
  Globe,
  Search,
  ShieldCheck,
  Star,
  X,
} from "lucide-react";
import React, { useMemo } from "react";
import { Badge, Button, Input, Select, SPRING_CRISP } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { FaviconAdapter } from "../platform/types.js";
import { ItemIcon } from "./ItemIcon.js";
import {
  extractPrimaryDomain,
  formatDisplayDomain,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type VaultSortDirection,
  type VaultSortField,
} from "./types.js";

export interface ItemListProps {
  items: DecryptedItemEntry[];
  folders?: DecryptedFolderEntry[];
  selectedItemId: string | null;
  onSelectItem: (id: string) => void;
  onNewItem?: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  sortField: VaultSortField;
  sortDirection: VaultSortDirection;
  onSortFieldChange: (field: VaultSortField) => void;
  onToggleSortDirection: () => void;
  faviconAdapter?: FaviconAdapter;
}

function getAccountSubtitle(entry: DecryptedItemEntry): string {
  const { item } = entry;
  switch (item.type) {
    case "login": {
      if (item.username.trim()) return item.username.trim();
      const emailField = item.customFields.find(
        (cf) => cf.type !== "hidden" && /email|mail/i.test(cf.label) && cf.value.trim().length > 0,
      );
      if (emailField) return emailField.value.trim();
      const domain = formatDisplayDomain(extractPrimaryDomain(item));
      return domain || item.urls[0]?.trim() || "";
    }
    case "card": {
      const last4 = item.cardNumber ? `•••• ${item.cardNumber.slice(-4)}` : "";
      return [item.cardholderName.trim(), last4].filter(Boolean).join(" · ");
    }
    case "note":
      return item.content.replace(/\s+/g, " ").trim().slice(0, 64);
    case "identity":
      return [item.email.trim(), item.fullName.trim()].filter(Boolean).join(" · ");
    case "wifi":
      return [item.ssid.trim(), item.securityType].filter(Boolean).join(" · ");
    case "license":
      return [item.softwareName.trim(), item.email.trim() || item.licensedTo.trim()]
        .filter(Boolean)
        .join(" · ");
  }
}

function formatRelativeUpdated(isoDate: string, locale: string): string {
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    return locale === "vi" ? "Vừa xong" : "Just now";
  }

  const units: Array<{ unit: Intl.RelativeTimeFormatUnit; seconds: number }> = [
    { unit: "year", seconds: 31_536_000 },
    { unit: "month", seconds: 2_592_000 },
    { unit: "day", seconds: 86_400 },
    { unit: "hour", seconds: 3_600 },
    { unit: "minute", seconds: 60 },
  ];

  for (const { unit, seconds } of units) {
    if (diffSec >= seconds) {
      const value = Math.floor(diffSec / seconds);
      try {
        const rtf = new Intl.RelativeTimeFormat(locale === "vi" ? "vi" : "en", {
          numeric: "always",
          style: "narrow",
        });
        return rtf.format(-value, unit);
      } catch {
        return `${value}${unit[0]} ago`;
      }
    }
  }
  return "";
}

export function ItemList({
  items,
  folders = [],
  selectedItemId,
  onSelectItem,
  searchQuery,
  onSearchChange,
  searchInputRef,
  sortField,
  sortDirection,
  onSortFieldChange,
  onToggleSortDirection,
  faviconAdapter,
}: ItemListProps) {
  const { t, locale } = useTranslation();

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of folders) {
      if (!entry.deletedAt) {
        map.set(entry.folder.id, entry.folder.name);
      }
    }
    return map;
  }, [folders]);

  return (
    <div className="flex h-full flex-col border-r border-[var(--vk-border)] bg-[var(--vk-list-bg)]">
      <div className="space-y-2.5 border-b border-[var(--vk-border)] p-3.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--vk-fg-subtle)]" />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t("vault.searchPlaceholder").replace(/\s*\(Ctrl\+K\)$/i, "")}
            className="pl-8 pr-16 text-[13px]"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label={t("app.clear")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--vk-fg-subtle)] hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none vk-mono absolute right-2 top-1/2 -translate-y-1/2 rounded-[5px] border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--vk-fg-subtle)]">
              Ctrl+K
            </kbd>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="vk-tabular text-xs text-[var(--vk-fg-subtle)]">
            {t("vault.itemCount", { count: items.length })}
          </span>
          <div className="flex items-center gap-1">
            <Select
              aria-label={t("vault.sortBy")}
              value={sortField}
              onChange={(e) => onSortFieldChange(e.target.value as VaultSortField)}
              className="h-7 w-auto border-transparent bg-transparent px-1.5 py-0 text-xs text-[var(--vk-fg-muted)] hover:border-[var(--vk-border)] hover:bg-[var(--vk-bg-elevated)]"
            >
              <option value="name">{t("vault.sortName")}</option>
              <option value="updatedAt">{t("vault.sortUpdated")}</option>
              <option value="createdAt">{t("vault.sortCreated")}</option>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onToggleSortDirection}
              className="h-7 w-7"
              title={`${sortDirection.toUpperCase()}`}
              aria-label={t("vault.sortBy")}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      <LayoutGroup id="vk-item-list">
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <p className="text-sm font-medium text-[var(--vk-fg)]">{t("vault.noItemsTitle")}</p>
              <p className="mt-1 text-xs text-[var(--vk-fg-muted)]">{t("vault.noItemsSubtitle")}</p>
            </div>
          ) : (
            items.map((entry) => {
              const selected = entry.item.id === selectedItemId;
              const isConflict = Boolean(entry.item.conflictOf);
              const subtitle = getAccountSubtitle(entry) || t(`vault.itemTypes.${entry.item.type}`);
              const displayDomain = formatDisplayDomain(extractPrimaryDomain(entry.item));
              const showDomainMeta = Boolean(displayDomain && displayDomain !== subtitle);
              const hasTotp = entry.item.type === "login" && Boolean(entry.item.totp);
              const folderName = entry.item.folderId
                ? (folderNameById.get(entry.item.folderId) ?? null)
                : null;
              const updatedLabel = formatRelativeUpdated(entry.item.updatedAt, locale);

              return (
                <button
                  key={entry.item.id}
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  data-testid={`vault-item-${entry.item.id}`}
                  onClick={() => onSelectItem(entry.item.id)}
                  className={cn(
                    "relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-[background-color,transform] duration-150 active:scale-[0.985] cursor-pointer",
                    !selected && "hover:bg-[var(--vk-bg-elevated)]/80",
                  )}
                >
                  {selected ? (
                    <motion.span
                      layoutId="vk-item-selected"
                      transition={SPRING_CRISP}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-xl border border-[var(--vk-selected-border)] bg-[var(--vk-selected-bg)] shadow-[var(--vk-shadow-sm)]"
                    />
                  ) : null}
                  <div className="relative z-10">
                    <ItemIcon item={entry.item} faviconAdapter={faviconAdapter} />
                  </div>
                  <div className="relative z-10 min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-semibold text-[var(--vk-fg)]">
                          {entry.item.name}
                        </span>
                        {entry.item.favorite ? (
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" />
                        ) : null}
                        {isConflict ? (
                          <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            Conflict
                          </Badge>
                        ) : null}
                      </div>
                      {updatedLabel ? (
                        <span className="vk-tabular shrink-0 text-[11px] text-[var(--vk-fg-subtle)]">
                          {updatedLabel}
                        </span>
                      ) : null}
                    </div>

                    <p className="mt-0.5 truncate text-xs text-[var(--vk-fg-muted)]">{subtitle}</p>

                    {showDomainMeta || hasTotp || folderName ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--vk-fg-subtle)]">
                        {showDomainMeta ? (
                          <span className="inline-flex min-w-0 max-w-[155px] items-center gap-1 truncate">
                            <Globe className="h-2.5 w-2.5 shrink-0 opacity-75" />
                            <span className="truncate">{displayDomain}</span>
                          </span>
                        ) : null}
                        {folderName ? (
                          <span className="inline-flex min-w-0 max-w-[110px] items-center gap-1 truncate">
                            <FolderIcon className="h-2.5 w-2.5 shrink-0 opacity-75" />
                            <span className="truncate">{folderName}</span>
                          </span>
                        ) : null}
                        {hasTotp ? (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[var(--vk-accent-soft)] px-1 py-0 text-[10px] font-medium text-[var(--vk-accent-soft-fg)]">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            2FA
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {entry.item.images && entry.item.images.length > 0 && entry.item.images[0] ? (
                    <div className="relative z-10 h-10 w-14 shrink-0 overflow-hidden rounded-md border border-[var(--vk-border)] bg-black/10">
                      <img
                        src={entry.item.images[0].dataUrl}
                        alt={entry.item.images[0].caption || entry.item.name}
                        className="h-full w-full object-cover"
                      />
                      {entry.item.images.length > 1 ? (
                        <span className="vk-tabular absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[9px] font-semibold leading-tight text-white">
                          +{entry.item.images.length - 1}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </LayoutGroup>
    </div>
  );
}
