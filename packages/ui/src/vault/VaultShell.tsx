import type {
  ChangePasswordRequest,
  DeleteAccountRequest,
  LoginItem,
  SyncUserKeys,
  VaultItem,
} from "@vaultkey/core";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import {
  FileSpreadsheet,
  Lock,
  Menu,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  EASE_OUT_EXPO,
  MacWindowControls,
  SPRING_CRISP,
  SpecularCard,
  VaultTumblerEmblem,
  useToast,
  type WindowControls,
} from "../components/index.js";
import { cn } from "../components/cn.js";
import { PasswordGeneratorPanel } from "../generator/PasswordGeneratorPanel.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { ClipboardStatus, FaviconAdapter, UiStyle, UserSettings } from "../platform/types.js";
import { SettingsPanel } from "../settings/SettingsPanel.js";
import { ItemDetail } from "./ItemDetail.js";
import { ItemEditor } from "./ItemEditor.js";
import { ItemList } from "./ItemList.js";
import { Sidebar } from "./Sidebar.js";
import {
  computeLocalSecuritySummary,
  getPrimarySecret,
  itemMatchesSearch,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type DecryptedTagEntry,
  type VaultNavFilter,
  type VaultSectionTab,
  type VaultSortDirection,
  type VaultSortField,
} from "./types.js";

export interface VaultShellProps {
  vaultId: string;
  email: string;
  currentKeys: SyncUserKeys;
  items: DecryptedItemEntry[];
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  settings: UserSettings;
  isOnline: boolean;
  isSyncing: boolean;
  pendingMutationsCount: number;
  clipboardStatus: ClipboardStatus;
  faviconAdapter?: FaviconAdapter;
  windowControls?: WindowControls;
  screenCaptureSupported?: boolean;
  biometricsAvailable?: boolean;
  biometricsEnabled?: boolean;
  onToggleBiometrics?: (enabled: boolean) => Promise<void>;
  onSyncNow: () => Promise<void> | void;
  onLock: () => Promise<void> | void;
  onCopySecret: (label: string, value: string) => Promise<void> | void;
  onSaveItem: (item: VaultItem, isNew: boolean) => Promise<void>;
  onMoveToTrash: (entry: DecryptedItemEntry) => Promise<void>;
  onRestoreItem: (entry: DecryptedItemEntry) => Promise<void>;
  onPermanentDeleteItem: (entry: DecryptedItemEntry) => Promise<void>;
  onKeepConflictBoth: (item: VaultItem) => Promise<void>;
  onDiscardConflictCopy: (item: VaultItem) => Promise<void>;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
  onCreateTag: (name: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void> | void;
  onChangeMasterPassword: (payload: ChangePasswordRequest) => Promise<{ keyVersion: number }>;
  onDeleteAccount: (payload: DeleteAccountRequest) => Promise<void>;
  renderWatchtowerTab?: () => React.ReactNode;
  renderImportExportTab?: () => React.ReactNode;
  renderSecurity2faSlot?: () => React.ReactNode;
  renderTotpSlot?: (item: LoginItem) => React.ReactNode;
  renderVersionHistorySlot?: (entry: DecryptedItemEntry) => React.ReactNode;
}

export function VaultShell(props: VaultShellProps) {
  const {
    vaultId,
    email,
    currentKeys,
    items,
    folders,
    tags,
    settings,
    isOnline,
    isSyncing,
    pendingMutationsCount,
    clipboardStatus,
    faviconAdapter,
    windowControls,
    screenCaptureSupported,
    biometricsAvailable,
    biometricsEnabled,
    onToggleBiometrics,
    onSyncNow,
    onLock,
    onCopySecret,
    onSaveItem,
    onMoveToTrash,
    onRestoreItem,
    onPermanentDeleteItem,
    onKeepConflictBoth,
    onDiscardConflictCopy,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onCreateTag,
    onUpdateSettings,
    onChangeMasterPassword,
    onDeleteAccount,
    renderWatchtowerTab,
    renderImportExportTab,
    renderSecurity2faSlot,
    renderTotpSlot,
    renderVersionHistorySlot,
  } = props;

  const { t, locale } = useTranslation();
  const { notify } = useToast();

  const uiStyle: UiStyle = settings.uiStyle ?? "minimal";
  const isGlass = uiStyle === "glass";

  const [activeTab, setActiveTab] = useState<VaultSectionTab>("vault");
  const [filter, setFilter] = useState<VaultNavFilter>({ kind: "all" });
  const [searchQuery, setSearchQuery] = useState("");
  const [sortField, setSortField] = useState<VaultSortField>("name");
  const [sortDirection, setSortDirection] = useState<VaultSortDirection>("asc");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [editorState, setEditorState] = useState<
    { mode: "closed" } | { mode: "create" } | { mode: "edit"; item: VaultItem }
  >({ mode: "closed" });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSearchFocusRef = useRef(false);

  const securitySummary = useMemo(() => computeLocalSecuritySummary(items), [items]);

  const activeSectionTitle = useMemo(() => {
    switch (filter.kind) {
      case "all":
        return isGlass ? (locale === "vi" ? "Tất cả" : "All") : t("vault.allItems");
      case "favorites":
        return t("vault.favorites");
      case "totp":
        return locale === "vi" ? "Mã xác thực 2FA" : "Two-factor codes";
      case "trash":
        return isGlass ? (locale === "vi" ? "Đã xóa" : "Deleted") : t("vault.trash");
      case "type":
        return t(`vault.itemTypes.${filter.itemType}`);
      case "folder":
        return (
          folders.find((f) => f.folder.id === filter.folderId)?.folder.name ?? t("vault.folders")
        );
      case "tag":
        return tags.find((tg) => tg.tag.id === filter.tagId)?.tag.name ?? t("vault.tags");
    }
  }, [filter, folders, tags, isGlass, locale, t]);

  const flushPendingSearchFocus = () => {
    if (pendingSearchFocusRef.current && searchInputRef.current) {
      searchInputRef.current.focus();
      pendingSearchFocusRef.current = false;
    }
  };

  useEffect(() => {
    if (activeTab !== "vault") {
      setMobileNavOpen(false);
    } else {
      flushPendingSearchFocus();
    }
  }, [activeTab]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [mobileNavOpen]);

  const filteredItems = useMemo(() => {
    const base = items.filter((entry) => {
      if (filter.kind === "trash") {
        if (!entry.deletedAt) return false;
      } else {
        if (entry.deletedAt) return false;
        if (filter.kind === "favorites" && !entry.item.favorite) return false;
        if (filter.kind === "totp" && !(entry.item.type === "login" && Boolean(entry.item.totp))) {
          return false;
        }
        if (filter.kind === "type" && entry.item.type !== filter.itemType) return false;
        if (filter.kind === "folder" && entry.item.folderId !== filter.folderId) return false;
        if (filter.kind === "tag" && !entry.item.tagIds.includes(filter.tagId)) return false;
      }
      return itemMatchesSearch(entry.item, searchQuery);
    });

    base.sort((a, b) => {
      let cmp = 0;
      if (sortField === "name") {
        cmp = a.item.name.localeCompare(b.item.name, undefined, { sensitivity: "base" });
      } else if (sortField === "updatedAt") {
        cmp = a.item.updatedAt.localeCompare(b.item.updatedAt);
      } else {
        cmp = a.item.createdAt.localeCompare(b.item.createdAt);
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });

    return base;
  }, [items, filter, searchQuery, sortField, sortDirection]);

  const selectedEntry = useMemo(
    () => items.find((e) => e.item.id === selectedItemId) ?? null,
    [items, selectedItemId],
  );

  const handleCopyWithToast = async (label: string, value: string) => {
    await onCopySecret(label, value);
    notify(t("vault.copiedField", { field: label }), "success");
  };

  // Global keyboard shortcuts: Ctrl+K, Ctrl+N, Ctrl+L, safe Ctrl+C
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        pendingSearchFocusRef.current = true;
        if (activeTab === "vault") {
          flushPendingSearchFocus();
        } else {
          setActiveTab("vault");
        }
        return;
      }

      if (key === "n") {
        e.preventDefault();
        setActiveTab("vault");
        setEditorState({ mode: "create" });
        return;
      }

      if (key === "l") {
        e.preventDefault();
        void onLock();
        return;
      }

      if (key === "c") {
        const selectionText =
          typeof window !== "undefined" ? (window.getSelection()?.toString() ?? "") : "";
        if (selectionText.length > 0) {
          return;
        }
        const activeEl = typeof document !== "undefined" ? document.activeElement : null;
        if (activeEl) {
          const tag = activeEl.tagName.toUpperCase();
          if (tag === "INPUT" || tag === "TEXTAREA" || activeEl.hasAttribute("contenteditable")) {
            return;
          }
        }
        if (activeTab === "vault" && editorState.mode === "closed" && selectedEntry) {
          const primary = getPrimarySecret(selectedEntry.item);
          if (primary) {
            e.preventDefault();
            void Promise.resolve(onCopySecret(primary.field, primary.value))
              .then(() => {
                notify(t("vault.copiedField", { field: primary.field }), "success");
              })
              .catch(() => {
                // Clipboard errors are handled by the platform adapter
              });
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, editorState.mode, selectedEntry, onLock, onCopySecret, notify, t]);

  const navTabs: Array<{
    id: VaultSectionTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: "vault", label: t("nav.vault"), icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    { id: "generator", label: t("nav.generator"), icon: <Sparkles className="h-3.5 w-3.5" /> },
    ...(renderWatchtowerTab
      ? [
          {
            id: "watchtower" as const,
            label: t("nav.watchtower"),
            icon: <Shield className="h-3.5 w-3.5" />,
          },
        ]
      : []),
    ...(renderImportExportTab
      ? [
          {
            id: "importExport" as const,
            label: t("nav.importExport"),
            icon: <FileSpreadsheet className="h-3.5 w-3.5" />,
          },
        ]
      : []),
    { id: "settings", label: t("nav.settings"), icon: <Settings className="h-3.5 w-3.5" /> },
  ];

  const uiStyleOptions: Array<{ id: UiStyle; label: string }> = [
    { id: "minimal", label: "UI 1" },
    { id: "glass", label: "UI 2 Glass" },
    { id: "classic", label: "Classic" },
  ];

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || !windowControls?.onStartDragging) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea, [role='button']")) {
      return;
    }
    windowControls.onStartDragging();
  };

  const handleHeaderDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!windowControls) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea, [role='button']")) {
      return;
    }
    windowControls.onToggleMaximize();
  };

  return (
    <div
      data-ui-style={uiStyle}
      className={cn(
        "flex h-screen w-full flex-col overflow-hidden text-[var(--vk-fg)]",
        isGlass ? "vk-glass-stage" : "bg-[var(--vk-bg)]",
      )}
    >
      <div
        className={cn("flex h-full w-full flex-col overflow-hidden", isGlass && "vk-glass-window")}
      >
        {/* Top Navigation Chrome (MacBook frameless titlebar + drag region) */}
        <header
          data-tauri-drag-region
          onMouseDown={handleHeaderMouseDown}
          onDoubleClick={handleHeaderDoubleClick}
          className={cn(
            "flex h-12 shrink-0 select-none items-center justify-between gap-2",
            isGlass
              ? "vk-glass-header"
              : "border-b border-[var(--vk-border)] bg-[var(--vk-bg-elevated)]",
          )}
        >
          <div className="flex h-full min-w-0 flex-1 items-center" data-tauri-drag-region>
            {/* Brand zone aligned cleanly with left rail width on desktop */}
            <div
              data-tauri-drag-region
              className={cn(
                "flex h-full shrink-0 items-center gap-3 px-3.5",
                isGlass
                  ? "md:w-64 md:border-r md:border-white/12"
                  : "md:w-60 md:border-r md:border-[var(--vk-border)] md:bg-[var(--vk-rail-bg)]",
              )}
            >
              {windowControls ? <MacWindowControls controls={windowControls} /> : null}

              {activeTab === "vault" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="md:hidden"
                  aria-label="Menu"
                  onClick={() => setMobileNavOpen((v) => !v)}
                >
                  {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                </Button>
              ) : null}

              <div className="flex items-center gap-2" data-tauri-drag-region>
                <VaultTumblerEmblem size={24} spinning={isSyncing} className="rounded-md" />
                <span className="hidden text-[14px] font-semibold tracking-tight text-[var(--vk-fg)] sm:inline">
                  {t("app.name")}
                </span>
              </div>
            </div>

            <LayoutGroup id="vk-primary-nav">
              <nav
                className="flex h-full min-w-0 items-center gap-2.5 overflow-x-auto overflow-y-hidden px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:gap-4 lg:px-4 xl:gap-5 xl:px-5"
                aria-label="Primary"
              >
                {navTabs.map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-label={tab.label}
                      title={tab.label}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setActiveTab(tab.id)}
                      className={cn(
                        "relative inline-flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-1 text-[13px] transition-colors duration-150 active:scale-[0.98] cursor-pointer",
                        active
                          ? "font-semibold text-[var(--vk-fg)]"
                          : "font-medium text-[var(--vk-fg-muted)] hover:text-[var(--vk-fg)]",
                      )}
                    >
                      <span aria-hidden="true" className="inline-flex">
                        {tab.icon}
                      </span>
                      <span className="hidden sm:inline">{tab.label}</span>
                      {active ? (
                        <motion.span
                          layoutId="vk-top-tab-indicator"
                          transition={SPRING_CRISP}
                          className={cn(
                            "absolute inset-x-0 bottom-0 h-[2px] rounded-full",
                            isGlass ? "bg-white" : "bg-[var(--vk-accent)]",
                          )}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </nav>
            </LayoutGroup>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 pr-3 xl:gap-2 xl:pr-4">
            {/* Live UI Style Switcher (UI 1 Minimal / UI 2 Apple Glass / Classic) */}
            <LayoutGroup id="vk-ui-style-switcher">
              <div
                role="group"
                aria-label="UI Style"
                data-testid="ui-style-switcher"
                className={cn(
                  "flex items-center rounded-full p-0.5 text-[11px]",
                  isGlass
                    ? "border border-white/18 bg-white/10"
                    : "border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]",
                )}
              >
                {uiStyleOptions.map((opt) => {
                  const active = uiStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      data-testid={`ui-style-${opt.id}`}
                      onClick={() => void onUpdateSettings({ uiStyle: opt.id })}
                      className={cn(
                        "relative rounded-full px-2.5 py-1 font-medium transition-colors duration-150 active:scale-[0.96] cursor-pointer",
                        active
                          ? isGlass
                            ? "text-white"
                            : "text-[var(--vk-fg)]"
                          : "text-[var(--vk-fg-muted)] hover:text-[var(--vk-fg)]",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="vk-ui-style-pill"
                          transition={SPRING_CRISP}
                          aria-hidden="true"
                          className={cn(
                            "absolute inset-0 rounded-full",
                            isGlass
                              ? "bg-white/24 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]"
                              : "bg-[var(--vk-bg-elevated)] shadow-[var(--vk-shadow-sm)]",
                          )}
                        />
                      ) : null}
                      <span className="relative z-10 whitespace-nowrap">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>

            {pendingMutationsCount > 0 ? (
              <Badge variant="warning">
                {t("app.pendingMutations", { count: pendingMutationsCount })}
              </Badge>
            ) : null}

            <Badge variant={isOnline ? "success" : "muted"} className="hidden 2xl:inline-flex">
              {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {isOnline ? t("app.online") : t("app.offline")}
            </Badge>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void onSyncNow()}
              disabled={isSyncing}
              title={t("app.syncNow")}
              aria-label={t("app.syncNow")}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isSyncing && "animate-spin")} />
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void onLock()}
              title={`${t("auth.lockVault")} (Ctrl+L)`}
              aria-label={t("auth.lockVault")}
              className={
                isGlass ? "vk-glass-pill rounded-full border-white/20 text-white" : undefined
              }
            >
              <Lock className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{t("auth.lockVault")}</span>
            </Button>

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setActiveTab("vault");
                setEditorState({ mode: "create" });
              }}
              title={`${t("vault.newItem")} (Ctrl+N)`}
              aria-label={t("vault.newItem")}
              className={isGlass || uiStyle === "minimal" ? "rounded-full" : undefined}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("vault.newItem")}</span>
            </Button>
          </div>
        </header>

        {/* Main Content */}
        <div className="relative flex-1 overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            {activeTab === "vault" ? (
              <motion.div
                key="tab-vault"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
                onAnimationStart={flushPendingSearchFocus}
                className="flex h-full w-full overflow-hidden"
              >
                {/* Mobile drawer sidebar */}
                <AnimatePresence>
                  {mobileNavOpen ? (
                    <motion.div
                      key="mobile-nav"
                      role="dialog"
                      aria-modal="true"
                      aria-label={t("nav.vault")}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.15 }}
                      className="fixed inset-0 z-40 flex md:hidden"
                    >
                      <motion.div
                        initial={{ x: -260 }}
                        animate={{ x: 0 }}
                        exit={{ x: -260 }}
                        transition={SPRING_CRISP}
                        className="w-64 border-r border-[var(--vk-border)] bg-[var(--vk-rail-bg)] shadow-[var(--vk-shadow-lg)]"
                      >
                        <Sidebar
                          email={email}
                          items={items}
                          folders={folders}
                          tags={tags}
                          filter={filter}
                          uiStyle={uiStyle}
                          securityIssueCount={securitySummary.issueCount}
                          isOnline={isOnline}
                          onSelectFilter={(next) => {
                            setFilter(next);
                            setMobileNavOpen(false);
                          }}
                          onOpenWatchtower={
                            renderWatchtowerTab
                              ? () => {
                                  setActiveTab("watchtower");
                                  setMobileNavOpen(false);
                                }
                              : undefined
                          }
                          onCreateFolder={onCreateFolder}
                          onRenameFolder={onRenameFolder}
                          onDeleteFolder={onDeleteFolder}
                          onCreateTag={onCreateTag}
                        />
                      </motion.div>
                      <div
                        className="flex-1 bg-slate-950/40"
                        onClick={() => setMobileNavOpen(false)}
                      />
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                {/* Pane 1: Sidebar (desktop) */}
                <div
                  className={cn(
                    "hidden shrink-0 border-r border-[var(--vk-border)] md:block",
                    isGlass ? "vk-glass-pane-rail w-64" : "w-60 bg-[var(--vk-rail-bg)]",
                  )}
                >
                  <Sidebar
                    email={email}
                    items={items}
                    folders={folders}
                    tags={tags}
                    filter={filter}
                    uiStyle={uiStyle}
                    securityIssueCount={securitySummary.issueCount}
                    isOnline={isOnline}
                    onSelectFilter={setFilter}
                    onOpenWatchtower={
                      renderWatchtowerTab ? () => setActiveTab("watchtower") : undefined
                    }
                    onCreateFolder={onCreateFolder}
                    onRenameFolder={onRenameFolder}
                    onDeleteFolder={onDeleteFolder}
                    onCreateTag={onCreateTag}
                  />
                </div>

                {/* Pane 2: Item List */}
                <div
                  className={cn(
                    "w-full shrink-0 md:w-[368px] lg:w-[396px]",
                    (selectedEntry || editorState.mode !== "closed") && "hidden md:block",
                  )}
                >
                  <ItemList
                    items={filteredItems}
                    folders={folders}
                    selectedItemId={selectedItemId}
                    onSelectItem={(id) => {
                      setSelectedItemId(id);
                      setEditorState({ mode: "closed" });
                    }}
                    onNewItem={() => setEditorState({ mode: "create" })}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                    searchInputRef={searchInputRef}
                    sortField={sortField}
                    sortDirection={sortDirection}
                    onSortFieldChange={setSortField}
                    onToggleSortDirection={() =>
                      setSortDirection((d) => (d === "asc" ? "desc" : "asc"))
                    }
                    faviconAdapter={faviconAdapter}
                    uiStyle={uiStyle}
                    activeSectionTitle={activeSectionTitle}
                    securityByItemId={securitySummary.byItemId}
                  />
                </div>

                {/* Pane 3: Item Detail or Editor */}
                <main
                  className={cn(
                    "flex-1 overflow-hidden",
                    isGlass ? "bg-transparent" : "bg-[var(--vk-bg)]",
                    !selectedEntry && editorState.mode === "closed" && "hidden md:block",
                  )}
                >
                  {selectedEntry || editorState.mode !== "closed" ? (
                    <div className="border-b border-[var(--vk-border)] px-3 py-2 md:hidden">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedItemId(null);
                          setEditorState({ mode: "closed" });
                        }}
                      >
                        {t("app.back")}
                      </Button>
                    </div>
                  ) : null}

                  {editorState.mode !== "closed" ? (
                    <ItemEditor
                      key={editorState.mode === "edit" ? editorState.item.id : "new"}
                      vaultId={vaultId}
                      initialItem={editorState.mode === "edit" ? editorState.item : undefined}
                      initialType={filter.kind === "type" ? filter.itemType : "login"}
                      folders={folders}
                      tags={tags}
                      defaultGeneratorOptions={settings.defaultGeneratorOptions}
                      onSave={async (saved, isNew) => {
                        await onSaveItem(saved, isNew);
                        setSelectedItemId(saved.id);
                        setEditorState({ mode: "closed" });
                      }}
                      onCancel={() => setEditorState({ mode: "closed" })}
                    />
                  ) : (
                    <ItemDetail
                      key={selectedEntry?.item.id ?? "empty"}
                      entry={selectedEntry}
                      allItems={items}
                      folders={folders}
                      tags={tags}
                      clipboardStatus={clipboardStatus}
                      faviconAdapter={faviconAdapter}
                      uiStyle={uiStyle}
                      securityStatus={
                        selectedEntry
                          ? securitySummary.byItemId.get(selectedEntry.item.id)
                          : undefined
                      }
                      onCopySecret={handleCopyWithToast}
                      onToggleFavorite={async (entry) => {
                        const updated: VaultItem = {
                          ...entry.item,
                          favorite: !entry.item.favorite,
                          updatedAt: new Date().toISOString(),
                        };
                        await onSaveItem(updated, false);
                      }}
                      onEdit={(entry) => setEditorState({ mode: "edit", item: entry.item })}
                      onMoveToTrash={onMoveToTrash}
                      onRestore={onRestoreItem}
                      onPermanentDelete={async (entry) => {
                        await onPermanentDeleteItem(entry);
                        if (selectedItemId === entry.item.id) {
                          setSelectedItemId(null);
                        }
                      }}
                      onKeepConflictBoth={onKeepConflictBoth}
                      onDiscardConflictCopy={async (conflictItem) => {
                        await onDiscardConflictCopy(conflictItem);
                        if (selectedItemId === conflictItem.id) {
                          setSelectedItemId(null);
                        }
                      }}
                      renderTotpSlot={renderTotpSlot}
                      renderVersionHistorySlot={renderVersionHistorySlot}
                    />
                  )}
                </main>
              </motion.div>
            ) : null}

            {activeTab === "generator" ? (
              <motion.div
                key="tab-generator"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="h-full overflow-y-auto bg-[var(--vk-bg-subtle)] p-6 sm:p-8"
              >
                <div className="mx-auto max-w-2xl">
                  <SpecularCard className="p-6 sm:p-8">
                    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-[22px] font-semibold tracking-tight text-[var(--vk-fg)]">
                        {t("generator.title")}
                      </h2>
                    </div>
                    <PasswordGeneratorPanel
                      defaultOptions={settings.defaultGeneratorOptions}
                      onOptionsChange={(opts) =>
                        void onUpdateSettings({ defaultGeneratorOptions: opts })
                      }
                      onCopyPassword={(pw) => handleCopyWithToast(t("vault.fields.password"), pw)}
                    />
                  </SpecularCard>
                </div>
              </motion.div>
            ) : null}

            {activeTab === "watchtower" && renderWatchtowerTab ? (
              <motion.div
                key="tab-watchtower"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="h-full"
              >
                {renderWatchtowerTab()}
              </motion.div>
            ) : null}

            {activeTab === "importExport" && renderImportExportTab ? (
              <motion.div
                key="tab-import-export"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="h-full"
              >
                {renderImportExportTab()}
              </motion.div>
            ) : null}

            {activeTab === "settings" ? (
              <motion.div
                key="tab-settings"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="h-full"
              >
                <SettingsPanel
                  email={email}
                  currentKeys={currentKeys}
                  settings={settings}
                  onUpdateSettings={onUpdateSettings}
                  onChangeMasterPassword={onChangeMasterPassword}
                  onDeleteAccount={onDeleteAccount}
                  screenCaptureSupported={screenCaptureSupported}
                  biometricsAvailable={biometricsAvailable}
                  biometricsEnabled={biometricsEnabled}
                  onToggleBiometrics={onToggleBiometrics}
                  renderImportExportSlot={renderImportExportTab}
                  renderSecurity2faSlot={renderSecurity2faSlot}
                />
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
