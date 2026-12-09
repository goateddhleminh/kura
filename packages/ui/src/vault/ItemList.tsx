import { LayoutGroup, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronRight,
  Folder as FolderIcon,
  Globe,
  Plus,
  Search,
  ShieldCheck,
  Star,
  X,
} from "lucide-react";
import React, { useMemo } from "react";
import { Badge, Input, Select, SPRING_CRISP } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { FaviconAdapter } from "../platform/types.js";
import { ItemIcon } from "./ItemIcon.js";
import { LoginMethodBadge } from "./LoginMethodBadge.js";
import {
  extractPrimaryDomain,
  formatDisplayDomain,
  isSsoLoginMethod,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type VaultSortDirection,
  type VaultSortField,
} from "./types.js";

export interface ItemListProps {
  items: DecryptedItemEntry[];
  allItems?: DecryptedItemEntry[];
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
  activeSectionTitle?: string;
}

function getAccountSubtitle(
  entry: DecryptedItemEntry,
  itemById: Map<string, DecryptedItemEntry>,
): string {
  const { item } = entry;
  switch (item.type) {
    case "login": {
      if (item.username.trim()) return item.username.trim();
      if (item.linkedAccountId) {
        const linked = itemById.get(item.linkedAccountId);
        if (linked && !linked.deletedAt && linked.item.type === "login") {
          const refLabel = linked.item.username.trim() || linked.item.name.trim();
          if (refLabel) return `via ${refLabel}`;
        }
      }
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

export function ItemList({
  items,
  allItems,
  folders = [],
  selectedItemId,
  onSelectItem,
  onNewItem,
  searchQuery,
  onSearchChange,
  searchInputRef,
  sortField,
  sortDirection,
  onSortFieldChange,
  onToggleSortDirection,
  faviconAdapter,
  activeSectionTitle,
}: ItemListProps) {
  const { t } = useTranslation();

  const itemById = useMemo(() => {
    const map = new Map<string, DecryptedItemEntry>();
    for (const entry of allItems ?? items) {
      map.set(entry.item.id, entry);
    }
    return map;
  }, [allItems, items]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of folders) {
      if (!entry.deletedAt) {
        map.set(entry.folder.id, entry.folder.name);
      }
    }
    return map;
  }, [folders]);

  const headingTitle = activeSectionTitle || t("vault.allItems");

  return (
    <div className="vk-glass-pane-list flex h-full flex-col border-r border-[var(--vk-border)]">
      {/* Header + Search */}
      <div className="space-y-2.5 border-b border-white/10 p-3.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="truncate text-[20px] font-semibold tracking-[-0.025em] text-white">
            {headingTitle}
          </h2>
          <Select
            aria-label={t("vault.sortBy")}
            value={sortField}
            onChange={(e) => onSortFieldChange(e.target.value as VaultSortField)}
            className="vk-glass-pill h-7 w-auto rounded-full px-2.5 py-0 text-[11px] font-medium text-white/90"
          >
            <option value="name">{t("vault.sortName")}</option>
            <option value="updatedAt">{t("vault.sortUpdated")}</option>
            <option value="createdAt">{t("vault.sortCreated")}</option>
          </Select>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/55" />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t("vault.searchPlaceholder").replace(/\s*\(Ctrl\+K\)$/i, "")}
            className="rounded-full border-white/15 bg-white/10 pl-8 pr-16 text-[13px] text-white placeholder:text-white/50"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label={t("app.clear")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[var(--vk-fg-subtle)] hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none vk-mono absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[5px] border border-white/20 bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-white/65">
              Ctrl+K
            </kbd>
          )}
        </div>
      </div>

      {/* Scrollable Account Rows */}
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
              const subtitle =
                getAccountSubtitle(entry, itemById) || t(`vault.itemTypes.${entry.item.type}`);
              const displayDomain = formatDisplayDomain(extractPrimaryDomain(entry.item));
              const showDomainMeta = Boolean(displayDomain && displayDomain !== subtitle);
              const hasTotp = entry.item.type === "login" && Boolean(entry.item.totp);
              const ssoMethod =
                entry.item.type === "login" && isSsoLoginMethod(entry.item.loginMethod)
                  ? entry.item.loginMethod
                  : undefined;
              const folderName = entry.item.folderId
                ? (folderNameById.get(entry.item.folderId) ?? null)
                : null;

              return (
                <button
                  key={entry.item.id}
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  data-testid={`vault-item-${entry.item.id}`}
                  onClick={() => onSelectItem(entry.item.id)}
                  className={cn(
                    "relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-[background-color,transform] duration-150 active:scale-[0.98] cursor-pointer",
                    !selected && "hover:bg-white/10",
                  )}
                >
                  {selected ? (
                    <motion.span
                      layoutId="vk-item-selected"
                      transition={SPRING_CRISP}
                      aria-hidden="true"
                      className="vk-glass-tile-active absolute inset-0 rounded-xl"
                    />
                  ) : null}
                  <div className="relative z-10">
                    <ItemIcon item={entry.item} faviconAdapter={faviconAdapter} />
                  </div>
                  <div className="relative z-10 min-w-0 flex-1">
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

                    <p className="mt-0.5 truncate text-xs text-[var(--vk-fg-muted)]">{subtitle}</p>

                    {ssoMethod || showDomainMeta || hasTotp || folderName ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--vk-fg-subtle)]">
                        {ssoMethod ? <LoginMethodBadge method={ssoMethod} compact /> : null}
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
                          <span className="inline-flex items-center gap-0.5 rounded bg-amber-400/20 px-1 py-0 text-[10px] font-medium text-amber-200">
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
                  <ChevronRight className="relative z-10 h-3.5 w-3.5 shrink-0 text-white/40" />
                </button>
              );
            })
          )}
        </div>
      </LayoutGroup>

      {/* Glass Floating Bottom Action Bar */}
      <div className="flex items-center justify-between border-t border-white/10 px-3.5 py-2.5">
        <button
          type="button"
          onClick={onToggleSortDirection}
          title={`${sortDirection.toUpperCase()}`}
          aria-label={t("vault.sortBy")}
          className="vk-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/85 active:scale-[0.94] cursor-pointer"
        >
          <ArrowUpDown className="h-3.5 w-3.5" />
        </button>
        <span className="vk-tabular text-xs font-medium text-white/75">
          {t("vault.itemCount", { count: items.length })}
        </span>
        {onNewItem ? (
          <button
            type="button"
            onClick={onNewItem}
            title={`${t("vault.newItem")} (Ctrl+N)`}
            aria-label={t("vault.newItem")}
            className="vk-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white active:scale-[0.94] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
          </button>
        ) : (
          <span className="w-8" />
        )}
      </div>
    </div>
  );
}
