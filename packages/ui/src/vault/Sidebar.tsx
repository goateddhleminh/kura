import type { ItemType } from "@vaultkey/core";
import { LayoutGroup, motion } from "framer-motion";
import {
  AlertCircle,
  Clock,
  Edit2,
  Folder as FolderIcon,
  FolderPlus,
  Globe,
  KeyRound,
  Layers,
  Plus,
  ShieldCheck,
  Star,
  Tag as TagIcon,
  Trash2,
  Wifi,
} from "lucide-react";
import React, { useId, useState } from "react";
import { Button, Input, SPRING_CRISP } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { UiStyle } from "../platform/types.js";
import { TypeGlyph } from "./ItemIcon.js";
import type {
  DecryptedFolderEntry,
  DecryptedItemEntry,
  DecryptedTagEntry,
  VaultNavFilter,
} from "./types.js";

const ITEM_TYPES: ItemType[] = ["login", "card", "note", "identity", "wifi", "license"];

export interface SidebarProps {
  email?: string;
  items: DecryptedItemEntry[];
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  filter: VaultNavFilter;
  uiStyle?: UiStyle;
  securityIssueCount?: number;
  isOnline?: boolean;
  onSelectFilter: (filter: VaultNavFilter) => void;
  onOpenWatchtower?: () => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
  onCreateTag: (name: string) => Promise<void>;
}

function SidebarRow({
  active,
  activeLayoutId,
  onClick,
  icon,
  label,
  count,
  badgeClassName,
  className,
}: {
  active: boolean;
  activeLayoutId: string;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count: number;
  badgeClassName?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "relative flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-[color,transform] duration-150 active:scale-[0.985] cursor-pointer",
        active
          ? "font-semibold text-[var(--vk-fg)]"
          : "font-medium text-[var(--vk-fg-muted)] hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)]",
        className,
      )}
    >
      {active ? (
        <motion.span
          layoutId={activeLayoutId}
          transition={SPRING_CRISP}
          className="absolute inset-0 rounded-lg bg-[var(--vk-surface-active)]"
          aria-hidden="true"
        />
      ) : null}
      <span className="relative z-10 flex items-center gap-2.5 truncate">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={cn(
          "relative z-10 vk-tabular text-[11px] text-[var(--vk-fg-subtle)]",
          badgeClassName,
        )}
      >
        {count}
      </span>
    </button>
  );
}

function GlassCategoryTile({
  active,
  onClick,
  icon,
  iconBg,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  iconBg: string;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "vk-glass-tile flex flex-col justify-between rounded-2xl p-3 text-left active:scale-[0.96] cursor-pointer",
        active && "vk-glass-tile-active",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className="flex h-7 w-7 items-center justify-center rounded-full text-white shadow-sm"
          style={{ backgroundColor: iconBg }}
        >
          {icon}
        </span>
        <span className="vk-tabular text-[15px] font-semibold tracking-tight text-white">
          {count}
        </span>
      </div>
      <span className="mt-2.5 truncate text-[12px] font-semibold text-white/90">{label}</span>
    </button>
  );
}

export function Sidebar({
  email,
  items,
  folders,
  tags,
  filter,
  uiStyle = "classic",
  securityIssueCount = 0,
  isOnline = true,
  onSelectFilter,
  onOpenWatchtower,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCreateTag,
}: SidebarProps) {
  const { t, locale } = useTranslation();
  const sidebarId = useId();
  const activeLayoutId = `${sidebarId}-active`;
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");

  const activeItems = items.filter((e) => !e.deletedAt);
  const trashedItems = items.filter((e) => Boolean(e.deletedAt));
  const totpItems = activeItems.filter((e) => e.item.type === "login" && Boolean(e.item.totp));
  const activeFolders = folders.filter((f) => !f.deletedAt);
  const activeTags = tags.filter((tg) => !tg.deletedAt);

  const countByType = (type: ItemType) => activeItems.filter((e) => e.item.type === type).length;

  const isSelected = (candidate: VaultNavFilter): boolean => {
    if (candidate.kind !== filter.kind) return false;
    if (candidate.kind === "type" && filter.kind === "type") {
      return candidate.itemType === filter.itemType;
    }
    if (candidate.kind === "folder" && filter.kind === "folder") {
      return candidate.folderId === filter.folderId;
    }
    if (candidate.kind === "tag" && filter.kind === "tag") {
      return candidate.tagId === filter.tagId;
    }
    return true;
  };

  const handleAddFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    await onCreateFolder(trimmed);
    setNewFolderName("");
    setNewFolderOpen(false);
  };

  const handleRenameFolderSubmit = async (e: React.FormEvent, folderId: string) => {
    e.preventDefault();
    const trimmed = editingFolderName.trim();
    if (!trimmed) return;
    await onRenameFolder(folderId, trimmed);
    setEditingFolderId(null);
    setEditingFolderName("");
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTagName.trim();
    if (!trimmed) return;
    await onCreateTag(trimmed);
    setNewTagName("");
    setNewTagOpen(false);
  };

  const renderFoldersAndTags = (isGlass: boolean) => (
    <>
      <div>
        <div className="mb-1.5 flex items-center justify-between px-2.5">
          <span
            className={cn(
              "text-[11px] font-semibold tracking-[0.04em]",
              isGlass ? "text-white/60" : "uppercase text-[var(--vk-fg-subtle)]",
            )}
          >
            {t("vault.folders")}
          </span>
          <button
            type="button"
            onClick={() => setNewFolderOpen((v) => !v)}
            title={t("vault.newFolder")}
            aria-label={t("vault.newFolder")}
            className="rounded-md p-1 text-[var(--vk-fg-subtle)] transition-colors duration-150 hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)] cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        {newFolderOpen ? (
          <form onSubmit={(e) => void handleAddFolder(e)} className="mb-2 flex gap-1.5 px-1">
            <Input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={t("vault.folderNamePlaceholder")}
              className="h-8 text-xs"
            />
            <Button type="submit" size="sm" className="h-8 px-2.5">
              {t("app.create")}
            </Button>
          </form>
        ) : null}

        <div className="space-y-0.5">
          {activeFolders.map((entry) => {
            const folderCount = activeItems.filter(
              (i) => i.item.folderId === entry.folder.id,
            ).length;
            if (editingFolderId === entry.folder.id) {
              return (
                <form
                  key={entry.folder.id}
                  onSubmit={(e) => void handleRenameFolderSubmit(e, entry.folder.id)}
                  className="flex gap-1 px-1 py-0.5"
                >
                  <Input
                    autoFocus
                    value={editingFolderName}
                    onChange={(e) => setEditingFolderName(e.target.value)}
                    className="h-7 text-xs"
                  />
                  <Button type="submit" size="sm" className="h-7 px-2">
                    {t("app.save")}
                  </Button>
                </form>
              );
            }
            return (
              <div key={entry.folder.id} className="group flex items-center gap-1">
                <SidebarRow
                  active={isSelected({ kind: "folder", folderId: entry.folder.id })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "folder", folderId: entry.folder.id })}
                  icon={<FolderIcon className="h-3.5 w-3.5 shrink-0 text-[var(--vk-fg-subtle)]" />}
                  label={entry.folder.name}
                  count={folderCount}
                  className="flex-1 min-w-0"
                />
                <div className="hidden items-center group-hover:flex">
                  <button
                    type="button"
                    aria-label={t("vault.renameFolder")}
                    onClick={() => {
                      setEditingFolderId(entry.folder.id);
                      setEditingFolderName(entry.folder.name);
                    }}
                    className="rounded p-1 text-[var(--vk-fg-muted)] hover:text-[var(--vk-fg)] cursor-pointer"
                  >
                    <Edit2 className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("vault.deleteFolder")}
                    onClick={() => void onDeleteFolder(entry.folder.id)}
                    className="rounded p-1 text-[var(--vk-fg-muted)] hover:text-[var(--vk-danger)] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between px-2.5">
          <span
            className={cn(
              "text-[11px] font-semibold tracking-[0.04em]",
              isGlass ? "text-white/60" : "uppercase text-[var(--vk-fg-subtle)]",
            )}
          >
            {t("vault.tags")}
          </span>
          <button
            type="button"
            onClick={() => setNewTagOpen((v) => !v)}
            title={t("vault.newTag")}
            aria-label={t("vault.newTag")}
            className="rounded-md p-1 text-[var(--vk-fg-subtle)] transition-colors duration-150 hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {newTagOpen ? (
          <form onSubmit={(e) => void handleAddTag(e)} className="mb-2 flex gap-1.5 px-1">
            <Input
              autoFocus
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder={t("vault.tagNamePlaceholder")}
              className="h-8 text-xs"
            />
            <Button type="submit" size="sm" className="h-8 px-2.5">
              {t("app.create")}
            </Button>
          </form>
        ) : null}

        <div className="space-y-0.5">
          {activeTags.map((entry) => (
            <SidebarRow
              key={entry.tag.id}
              active={isSelected({ kind: "tag", tagId: entry.tag.id })}
              activeLayoutId={activeLayoutId}
              onClick={() => onSelectFilter({ kind: "tag", tagId: entry.tag.id })}
              icon={<TagIcon className="h-3.5 w-3.5 shrink-0 text-[var(--vk-fg-subtle)]" />}
              label={entry.tag.name}
              count={activeItems.filter((i) => i.item.tagIds.includes(entry.tag.id)).length}
            />
          ))}
        </div>
      </div>
    </>
  );

  // =========================================================================
  // UI 2: Apple Glass Spatial Sidebar (2x3 Category Tiles + Frosted Groups)
  // =========================================================================
  if (uiStyle === "glass") {
    const favoritesCount = activeItems.filter((e) => e.item.favorite).length;
    return (
      <aside className="flex h-full flex-col justify-between overflow-hidden">
        <LayoutGroup id={sidebarId}>
          <div className="flex-1 space-y-5 overflow-y-auto px-3.5 py-4">
            <div className="px-1">
              <h2 className="text-[20px] font-bold tracking-[-0.025em] text-white">
                {locale === "vi" ? "Mật khẩu" : "Passwords"}
              </h2>
            </div>

            {/* 2x3 Apple Category Tiles */}
            <div className="grid grid-cols-2 gap-2.5">
              <GlassCategoryTile
                active={isSelected({ kind: "all" })}
                onClick={() => onSelectFilter({ kind: "all" })}
                icon={<KeyRound className="h-3.5 w-3.5" />}
                iconBg="#0A84FF"
                label={locale === "vi" ? "Tất cả" : "All"}
                count={activeItems.length}
              />
              <GlassCategoryTile
                active={isSelected({ kind: "type", itemType: "login" })}
                onClick={() => onSelectFilter({ kind: "type", itemType: "login" })}
                icon={<Globe className="h-3.5 w-3.5" />}
                iconBg="#30D158"
                label={t("vault.itemTypes.login")}
                count={countByType("login")}
              />
              <GlassCategoryTile
                active={isSelected({ kind: "totp" })}
                onClick={() => onSelectFilter({ kind: "totp" })}
                icon={<Clock className="h-3.5 w-3.5" />}
                iconBg="#D9A300"
                label={locale === "vi" ? "Mã 2FA" : "Codes"}
                count={totpItems.length}
              />
              <GlassCategoryTile
                active={isSelected({ kind: "type", itemType: "wifi" })}
                onClick={() => onSelectFilter({ kind: "type", itemType: "wifi" })}
                icon={<Wifi className="h-3.5 w-3.5" />}
                iconBg="#32ADE6"
                label="Wi-Fi"
                count={countByType("wifi")}
              />
              <GlassCategoryTile
                active={false}
                onClick={() => onOpenWatchtower?.()}
                icon={<AlertCircle className="h-3.5 w-3.5" />}
                iconBg="#FF453A"
                label={locale === "vi" ? "Bảo mật" : "Security"}
                count={securityIssueCount}
              />
              <GlassCategoryTile
                active={isSelected({ kind: "trash" })}
                onClick={() => onSelectFilter({ kind: "trash" })}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                iconBg="#FF9F0A"
                label={locale === "vi" ? "Đã xóa" : "Deleted"}
                count={trashedItems.length}
              />
            </div>

            {/* Secondary quick categories */}
            <div className="space-y-0.5">
              <SidebarRow
                active={isSelected({ kind: "favorites" })}
                activeLayoutId={activeLayoutId}
                onClick={() => onSelectFilter({ kind: "favorites" })}
                icon={<Star className="h-3.5 w-3.5 text-amber-300" />}
                label={t("vault.favorites")}
                count={favoritesCount}
              />
              {(["card", "note", "identity", "license"] as ItemType[]).map((itemType) => (
                <SidebarRow
                  key={itemType}
                  active={isSelected({ kind: "type", itemType })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "type", itemType })}
                  icon={<TypeGlyph type={itemType} className="h-3.5 w-3.5 text-white/60" />}
                  label={t(`vault.itemTypes.${itemType}`)}
                  count={countByType(itemType)}
                />
              ))}
            </div>

            {renderFoldersAndTags(true)}
          </div>
        </LayoutGroup>

        {email ? (
          <div className="border-t border-white/15 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-white/65">
              <span className="truncate font-medium text-white/85" title={email}>
                {email}
              </span>
              <kbd className="vk-mono shrink-0 rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] text-white/75">
                Ctrl+L
              </kbd>
            </div>
          </div>
        ) : null}
      </aside>
    );
  }

  // =========================================================================
  // UI 1: Minimal Editorial Mac Vault Sidebar (Latchkey-inspired)
  // =========================================================================
  if (uiStyle === "minimal") {
    const initials = (email?.split("@")[0] ?? "VK").slice(0, 2).toUpperCase();
    return (
      <aside className="flex h-full flex-col justify-between overflow-hidden">
        <LayoutGroup id={sidebarId}>
          <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
            <div>
              <div className="mb-1.5 px-2.5 text-[11px] font-medium text-[var(--vk-fg-subtle)]">
                {t("nav.vault")}
              </div>
              <div className="space-y-0.5">
                <SidebarRow
                  active={isSelected({ kind: "all" })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "all" })}
                  icon={<Layers className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />}
                  label={t("vault.allItems")}
                  count={activeItems.length}
                />
                {ITEM_TYPES.map((itemType) => (
                  <SidebarRow
                    key={itemType}
                    active={isSelected({ kind: "type", itemType })}
                    activeLayoutId={activeLayoutId}
                    onClick={() => onSelectFilter({ kind: "type", itemType })}
                    icon={
                      <TypeGlyph
                        type={itemType}
                        className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]"
                      />
                    }
                    label={t(`vault.itemTypes.${itemType}`)}
                    count={countByType(itemType)}
                  />
                ))}
                <SidebarRow
                  active={isSelected({ kind: "favorites" })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "favorites" })}
                  icon={<Star className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />}
                  label={t("vault.favorites")}
                  count={activeItems.filter((e) => e.item.favorite).length}
                />
                <SidebarRow
                  active={isSelected({ kind: "trash" })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "trash" })}
                  icon={<Trash2 className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />}
                  label={t("vault.trash")}
                  count={trashedItems.length}
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 px-2.5 text-[11px] font-medium text-[var(--vk-fg-subtle)]">
                {locale === "vi" ? "Bảo mật" : "Security"}
              </div>
              <div className="space-y-0.5">
                {onOpenWatchtower ? (
                  <SidebarRow
                    active={false}
                    activeLayoutId={activeLayoutId}
                    onClick={onOpenWatchtower}
                    icon={<ShieldCheck className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />}
                    label={locale === "vi" ? "Kiểm tra bảo mật" : "Security check"}
                    count={securityIssueCount}
                    badgeClassName={
                      securityIssueCount > 0
                        ? "rounded-md bg-[var(--vk-warning-soft)] px-1.5 py-0.5 font-semibold text-[var(--vk-warning)]"
                        : undefined
                    }
                  />
                ) : null}
                <SidebarRow
                  active={isSelected({ kind: "totp" })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "totp" })}
                  icon={<Clock className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />}
                  label={locale === "vi" ? "Mã xác thực 2FA" : "Two-factor codes"}
                  count={totpItems.length}
                />
              </div>
            </div>

            {renderFoldersAndTags(false)}
          </div>
        </LayoutGroup>

        {email ? (
          <div className="border-t border-[var(--vk-border)] px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--vk-accent)] text-[11px] font-semibold text-[var(--vk-accent-fg)]">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-medium text-[var(--vk-fg)]" title={email}>
                  {email}
                </p>
                <p className="truncate text-[10.5px] text-[var(--vk-fg-subtle)]">
                  {isOnline
                    ? locale === "vi"
                      ? "Kho mã hóa sẵn sàng"
                      : "Encrypted vault active"
                    : locale === "vi"
                      ? "Chế độ cục bộ"
                      : "Local offline vault"}
                </p>
              </div>
            </div>
          </div>
        ) : null}
      </aside>
    );
  }

  // =========================================================================
  // Classic VaultKey Sidebar
  // =========================================================================
  return (
    <aside className="flex h-full flex-col justify-between overflow-hidden">
      <LayoutGroup id={sidebarId}>
        <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          <div className="space-y-0.5">
            <SidebarRow
              active={isSelected({ kind: "all" })}
              activeLayoutId={activeLayoutId}
              onClick={() => onSelectFilter({ kind: "all" })}
              icon={<Layers className="h-4 w-4 text-[var(--vk-fg-subtle)]" />}
              label={t("vault.allItems")}
              count={activeItems.length}
            />
            <SidebarRow
              active={isSelected({ kind: "favorites" })}
              activeLayoutId={activeLayoutId}
              onClick={() => onSelectFilter({ kind: "favorites" })}
              icon={<Star className="h-4 w-4 text-[var(--vk-fg-subtle)]" />}
              label={t("vault.favorites")}
              count={activeItems.filter((e) => e.item.favorite).length}
            />
            <SidebarRow
              active={isSelected({ kind: "totp" })}
              activeLayoutId={activeLayoutId}
              onClick={() => onSelectFilter({ kind: "totp" })}
              icon={<Clock className="h-4 w-4 text-[var(--vk-fg-subtle)]" />}
              label={locale === "vi" ? "Mã 2FA" : "Two-factor codes"}
              count={totpItems.length}
            />
            <SidebarRow
              active={isSelected({ kind: "trash" })}
              activeLayoutId={activeLayoutId}
              onClick={() => onSelectFilter({ kind: "trash" })}
              icon={<Trash2 className="h-4 w-4 text-[var(--vk-fg-subtle)]" />}
              label={t("vault.trash")}
              count={trashedItems.length}
            />
          </div>

          <div>
            <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--vk-fg-subtle)]">
              {t("vault.types")}
            </div>
            <div className="space-y-0.5">
              {ITEM_TYPES.map((itemType) => (
                <SidebarRow
                  key={itemType}
                  active={isSelected({ kind: "type", itemType })}
                  activeLayoutId={activeLayoutId}
                  onClick={() => onSelectFilter({ kind: "type", itemType })}
                  icon={
                    <TypeGlyph type={itemType} className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />
                  }
                  label={t(`vault.itemTypes.${itemType}`)}
                  count={countByType(itemType)}
                />
              ))}
            </div>
          </div>

          {renderFoldersAndTags(false)}
        </div>
      </LayoutGroup>

      {email ? (
        <div className="border-t border-[var(--vk-border)] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--vk-fg-subtle)]">
            <span className="truncate font-medium text-[var(--vk-fg-muted)]" title={email}>
              {email}
            </span>
            <kbd className="vk-mono shrink-0 rounded border border-[var(--vk-border-strong)] bg-[var(--vk-bg-elevated)] px-1.5 py-0.5 text-[10px]">
              Ctrl+L
            </kbd>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
