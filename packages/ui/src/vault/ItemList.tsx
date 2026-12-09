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
import { Badge, Button, Input, Select, SPRING_CRISP } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { FaviconAdapter, UiStyle } from "../platform/types.js";
import { ItemIcon } from "./ItemIcon.js";
import {
  extractPrimaryDomain,
  formatDisplayDomain,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type ItemSecurityStatus,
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
  uiStyle?: UiStyle;
  activeSectionTitle?: string;
  securityByItemId?: Map<string, ItemSecurityStatus>;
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

function getAlphaGroupKey(name: string): string {
  const first = name.trim().charAt(0).toUpperCase();
  if (first >= "A" && first <= "Z") return first;
  return "#";
}

export function ItemList({
  items,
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
  uiStyle = "classic",
  activeSectionTitle,
  securityByItemId,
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

  const isMinimal = uiStyle === "minimal";
  const isGlass = uiStyle === "glass";
  const showAlphaHeaders = isMinimal && sortField === "name" && items.length > 0;
  const headingTitle = activeSectionTitle || t("vault.allItems");

  let lastAlphaHeader = "";

  return (
    <div
      className={cn(
        "flex h-full flex-col border-r border-[var(--vk-border)]",
        isGlass ? "vk-glass-pane-list" : "bg-[var(--vk-list-bg)]",
      )}
    >
      {/* Header + Search */}
      <div
        className={cn(
          "space-y-2.5 p-3.5",
          isGlass ? "border-b border-white/10" : "border-b border-[var(--vk-border)]",
        )}
      >
        {isMinimal || isGlass ? (
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <h2
                className={cn(
                  "truncate font-semibold tracking-[-0.025em]",
                  isGlass ? "text-[20px] text-white" : "text-[18px] text-[var(--vk-fg)]",
                )}
              >
                {headingTitle}
              </h2>
              {isMinimal ? (
                <span className="vk-tabular text-sm font-medium text-[var(--vk-fg-subtle)]">
                  {items.length}
                </span>
              ) : null}
            </div>

            {isMinimal && onNewItem ? (
              <button
                type="button"
                onClick={onNewItem}
                title={`${t("vault.newItem")} (Ctrl+N)`}
                aria-label={t("vault.newItem")}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--vk-border-strong)] bg-[var(--vk-bg-elevated)] text-[var(--vk-fg)] transition-[background-color,transform] duration-150 hover:bg-[var(--vk-bg-subtle)] active:scale-[0.94] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {isGlass ? (
              <div className="flex items-center gap-1">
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
            ) : null}
          </div>
        ) : null}

        <div className="relative">
          <Search
            className={cn(
              "pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2",
              isGlass ? "text-white/55" : "text-[var(--vk-fg-subtle)]",
            )}
          />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              isMinimal && items.length > 0
                ? `${t("app.search")} ${items.length} ${headingTitle.toLowerCase()}`
                : t("vault.searchPlaceholder").replace(/\s*\(Ctrl\+K\)$/i, "")
            }
            className={cn(
              "pl-8 pr-16 text-[13px]",
              (isMinimal || isGlass) && "rounded-full",
              isGlass && "border-white/15 bg-white/10 text-white placeholder:text-white/50",
            )}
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
            <kbd
              className={cn(
                "pointer-events-none vk-mono absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[5px] border px-1.5 py-0.5 text-[10px] font-medium",
                isGlass
                  ? "border-white/20 bg-white/10 text-white/65"
                  : "border-[var(--vk-border)] bg-[var(--vk-bg-subtle)] text-[var(--vk-fg-subtle)]",
              )}
            >
              Ctrl+K
            </kbd>
          )}
        </div>

        {!isGlass ? (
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
        ) : null}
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
              const subtitle = getAccountSubtitle(entry) || t(`vault.itemTypes.${entry.item.type}`);
              const displayDomain = formatDisplayDomain(extractPrimaryDomain(entry.item));
              const showDomainMeta = Boolean(displayDomain && displayDomain !== subtitle);
              const hasTotp = entry.item.type === "login" && Boolean(entry.item.totp);
              const folderName = entry.item.folderId
                ? (folderNameById.get(entry.item.folderId) ?? null)
                : null;
              const updatedLabel = formatRelativeUpdated(entry.item.updatedAt, locale);
              const secStatus = securityByItemId?.get(entry.item.id);
              const alphaKey = showAlphaHeaders ? getAlphaGroupKey(entry.item.name) : "";
              const renderAlpha = showAlphaHeaders && alphaKey !== lastAlphaHeader;
              if (renderAlpha) {
                lastAlphaHeader = alphaKey;
              }

              return (
                <React.Fragment key={entry.item.id}>
                  {renderAlpha ? (
                    <div className="px-2.5 pb-0.5 pt-2.5 text-[11px] font-semibold text-[var(--vk-fg-subtle)]">
                      {alphaKey}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    aria-current={selected ? "true" : undefined}
                    data-testid={`vault-item-${entry.item.id}`}
                    onClick={() => onSelectItem(entry.item.id)}
                    className={cn(
                      "relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-[background-color,transform] duration-150 active:scale-[0.98] cursor-pointer",
                      !selected &&
                        (isGlass ? "hover:bg-white/10" : "hover:bg-[var(--vk-surface-hover)]"),
                    )}
                  >
                    {selected ? (
                      <motion.span
                        layoutId="vk-item-selected"
                        transition={SPRING_CRISP}
                        aria-hidden="true"
                        className={cn(
                          "absolute inset-0 rounded-xl",
                          isGlass
                            ? "vk-glass-tile-active"
                            : "border border-[var(--vk-selected-border)] bg-[var(--vk-selected-bg)] shadow-[var(--vk-shadow-sm)]",
                        )}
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

                        {isMinimal && secStatus && (secStatus.weak || secStatus.reusedCount > 0) ? (
                          <span
                            className={cn(
                              "shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold",
                              secStatus.weak
                                ? "bg-[var(--vk-danger-soft)] text-[var(--vk-danger)]"
                                : "bg-[var(--vk-warning-soft)] text-[var(--vk-warning)]",
                            )}
                          >
                            {secStatus.weak
                              ? locale === "vi"
                                ? "Yếu"
                                : "Weak"
                              : locale === "vi"
                                ? "Trùng lặp"
                                : "Reused"}
                          </span>
                        ) : updatedLabel && !isGlass ? (
                          <span className="vk-tabular shrink-0 text-[11px] text-[var(--vk-fg-subtle)]">
                            {updatedLabel}
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-0.5 truncate text-xs text-[var(--vk-fg-muted)]">
                        {subtitle}
                      </p>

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
                            <span
                              className={cn(
                                "inline-flex items-center gap-0.5 rounded px-1 py-0 text-[10px] font-medium",
                                isGlass
                                  ? "bg-amber-400/20 text-amber-200"
                                  : "bg-[var(--vk-accent-soft)] text-[var(--vk-accent-soft-fg)]",
                              )}
                            >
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
                    {isGlass ? (
                      <ChevronRight className="relative z-10 h-3.5 w-3.5 shrink-0 text-white/40" />
                    ) : null}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </LayoutGroup>

      {/* Glass Floating Bottom Action Bar (Apple Passwords style) */}
      {isGlass ? (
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
      ) : null}
    </div>
  );
}
