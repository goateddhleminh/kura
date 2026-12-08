import type { ItemType } from "@vaultkey/core";
import { LayoutGroup, motion } from "framer-motion";
import {
  Edit2,
  Folder as FolderIcon,
  FolderPlus,
  Layers,
  Plus,
  Star,
  Tag as TagIcon,
  Trash2,
} from "lucide-react";
import React, { useId, useState } from "react";
import { Button, Input, SPRING_CRISP } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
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
  onSelectFilter: (filter: VaultNavFilter) => void;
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
  className,
}: {
  active: boolean;
  activeLayoutId: string;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count: number;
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
      <span className="relative z-10 vk-tabular text-[11px] text-[var(--vk-fg-subtle)]">
        {count}
      </span>
    </button>
  );
}

export function Sidebar({
  email,
  items,
  folders,
  tags,
  filter,
  onSelectFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCreateTag,
}: SidebarProps) {
  const { t } = useTranslation();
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

          <div>
            <div className="mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--vk-fg-subtle)]">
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
                      icon={
                        <FolderIcon className="h-3.5 w-3.5 shrink-0 text-[var(--vk-fg-subtle)]" />
                      }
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
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--vk-fg-subtle)]">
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
