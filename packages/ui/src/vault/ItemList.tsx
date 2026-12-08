import { LayoutGroup, motion } from "framer-motion";
import { AlertTriangle, ArrowUpDown, Plus, Search, Star } from "lucide-react";
import React from "react";
import { Badge, Button, Input, Select, SPRING_CRISP } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { FaviconAdapter } from "../platform/types.js";
import { ItemIcon } from "./ItemIcon.js";
import type { DecryptedItemEntry, VaultSortDirection, VaultSortField } from "./types.js";

export interface ItemListProps {
  items: DecryptedItemEntry[];
  selectedItemId: string | null;
  onSelectItem: (id: string) => void;
  onNewItem: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  sortField: VaultSortField;
  sortDirection: VaultSortDirection;
  onSortFieldChange: (field: VaultSortField) => void;
  onToggleSortDirection: () => void;
  faviconAdapter?: FaviconAdapter;
}

function getSecondarySubtitle(entry: DecryptedItemEntry): string {
  const { item } = entry;
  switch (item.type) {
    case "login":
      return item.username || item.urls[0] || "";
    case "card":
      return item.cardNumber ? `•••• ${item.cardNumber.slice(-4)}` : item.cardholderName;
    case "note":
      return item.content.slice(0, 60);
    case "identity":
      return item.email || item.fullName;
    case "wifi":
      return item.ssid || item.securityType;
    case "license":
      return item.softwareName || item.licensedTo;
  }
}

export function ItemList({
  items,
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
}: ItemListProps) {
  const { t } = useTranslation();

  return (
    <div className="flex h-full flex-col border-r border-[var(--vk-border)] bg-[var(--vk-list-bg)]">
      <div className="space-y-2.5 border-b border-[var(--vk-border)] p-3.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--vk-fg-subtle)]" />
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t("vault.searchPlaceholder")}
              className="pl-8 text-[13px]"
            />
          </div>
          <Button
            type="button"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={onNewItem}
            title={`${t("vault.newItem")} (Ctrl+N)`}
            aria-label={t("vault.newItem")}
          >
            <Plus className="h-4 w-4" />
          </Button>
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
        <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <p className="text-sm font-medium text-[var(--vk-fg)]">{t("vault.noItemsTitle")}</p>
              <p className="mt-1 text-xs text-[var(--vk-fg-muted)]">{t("vault.noItemsSubtitle")}</p>
            </div>
          ) : (
            items.map((entry) => {
              const selected = entry.item.id === selectedItemId;
              const isConflict = Boolean(entry.item.conflictOf);
              return (
                <button
                  key={entry.item.id}
                  type="button"
                  data-testid={`vault-item-${entry.item.id}`}
                  onClick={() => onSelectItem(entry.item.id)}
                  className={cn(
                    "relative flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-[background-color,transform] duration-150 active:scale-[0.985] cursor-pointer",
                    !selected && "hover:bg-[var(--vk-bg-elevated)]/80",
                  )}
                >
                  {selected ? (
                    <motion.span
                      layoutId="vk-item-selected"
                      transition={SPRING_CRISP}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-lg border border-[var(--vk-selected-border)] bg-[var(--vk-selected-bg)] shadow-[var(--vk-shadow-sm)]"
                    />
                  ) : null}
                  <div className="relative z-10">
                    <ItemIcon item={entry.item} faviconAdapter={faviconAdapter} />
                  </div>
                  <div className="relative z-10 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-medium text-[var(--vk-fg)]">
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
                    <p className="mt-0.5 truncate text-xs text-[var(--vk-fg-muted)]">
                      {getSecondarySubtitle(entry) || t(`vault.itemTypes.${entry.item.type}`)}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </LayoutGroup>
    </div>
  );
}
