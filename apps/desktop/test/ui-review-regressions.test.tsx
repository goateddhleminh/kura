import type { PasswordGeneratorOptions, SyncUserKeys } from "@vaultkey/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  I18nProvider,
  ItemImagesEditor,
  ItemImagesGallery,
  ItemList,
  MorphCopyButton,
  PasswordGeneratorPanel,
  ToastProvider,
  VaultShell,
  itemMatchesSearch,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type UserSettings,
} from "@vaultkey/ui";

afterEach(() => {
  cleanup();
});

const DEFAULT_SETTINGS: UserSettings = {
  autoLockMinutes: 5,
  clipboardClearSeconds: 30,
  theme: "light",
  locale: "en",
  screenCaptureProtection: false,
  defaultGeneratorOptions: {
    mode: "random",
    length: 20,
    uppercase: true,
    lowercase: true,
    digits: true,
    symbols: true,
    excludeAmbiguous: false,
  },
};

const DUMMY_KEYS: SyncUserKeys = {
  kdfAlgorithm: "argon2id",
  kdfMemoryKiB: 65536,
  kdfIterations: 3,
  kdfParallelism: 1,
  salt: "AAAAAAAAAAAAAAAAAAAAAA",
  wrappedVaultKey: "{}",
  wrappedVaultKeyByRecovery: null,
  publicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  wrappedPrivateKey: "{}",
  keyVersion: 1,
};

describe("Code review regression tests (@vaultkey/ui)", () => {
  it("PasswordGeneratorPanel does not auto-regenerate with unstable inline onOptionsChange and only regenerates on click", async () => {
    const onOptionsSpy = vi.fn();

    function StatefulHost() {
      const [savedOpts, setSavedOpts] = useState<PasswordGeneratorOptions>(
        DEFAULT_SETTINGS.defaultGeneratorOptions,
      );
      return (
        <I18nProvider>
          <div data-testid="saved-mode">{savedOpts.mode}</div>
          <PasswordGeneratorPanel
            defaultOptions={savedOpts}
            onOptionsChange={(next) => {
              onOptionsSpy(next);
              setSavedOpts(next);
            }}
          />
        </I18nProvider>
      );
    }

    render(<StatefulHost />);
    const readout = screen.getByTestId("generated-password");
    const initialPassword = readout.textContent ?? "";
    expect(initialPassword.length).toBeGreaterThanOrEqual(8);

    // Mount must not trigger an immediate persistence loop
    await new Promise((r) => setTimeout(r, 40));
    expect(onOptionsSpy).toHaveBeenCalledTimes(0);
    expect(screen.getByTestId("generated-password").textContent).toBe(initialPassword);

    // Changing length saves options once without auto-regenerating the displayed password
    const slider = document.querySelector('input[type="range"]') as HTMLInputElement;
    expect(slider).not.toBeNull();
    fireEvent.change(slider, { target: { value: "28" } });

    await waitFor(() => {
      expect(onOptionsSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId("generated-password").textContent).toBe(initialPassword);

    // Clicking Regenerate generates a new password using the updated options
    fireEvent.click(screen.getByRole("button", { name: /Regenerate/i }));
    const nextPassword = screen.getByTestId("generated-password").textContent ?? "";
    expect(nextPassword).not.toBe(initialPassword);
    expect(nextPassword.length).toBe(28);
    expect(onOptionsSpy).toHaveBeenCalledTimes(1);
  });

  it("MorphCopyButton does not show copied state when onCopy rejects and succeeds when it resolves", async () => {
    const rejectingCopy = vi.fn().mockRejectedValue(new Error("Clipboard denied"));
    const { rerender } = render(
      <MorphCopyButton onCopy={rejectingCopy} ariaLabel="Copy password" />,
    );

    const btn = screen.getByRole("button", { name: "Copy password" });
    fireEvent.click(btn);
    await new Promise((r) => setTimeout(r, 20));
    expect(rejectingCopy).toHaveBeenCalledTimes(1);
    expect(btn.className).not.toContain("vk-success-soft");

    const resolvingCopy = vi.fn().mockResolvedValue(undefined);
    rerender(<MorphCopyButton onCopy={resolvingCopy} ariaLabel="Copy password" />);
    fireEvent.click(btn);
    await waitFor(() => {
      expect(btn.className).toContain("vk-success-soft");
    });
  });

  it("VaultShell exposes accessible nav labels and focuses search input on Ctrl+K from another tab", async () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <VaultShell
            vaultId="vault-1"
            email="demo@vaultkey.local"
            currentKeys={DUMMY_KEYS}
            items={[]}
            folders={[]}
            tags={[]}
            settings={DEFAULT_SETTINGS}
            isOnline={true}
            isSyncing={false}
            pendingMutationsCount={0}
            clipboardStatus={{ active: false, remainingSeconds: 0, digest: null }}
            onSyncNow={vi.fn()}
            onLock={vi.fn()}
            onCopySecret={vi.fn()}
            onSaveItem={vi.fn()}
            onMoveToTrash={vi.fn()}
            onRestoreItem={vi.fn()}
            onPermanentDeleteItem={vi.fn()}
            onKeepConflictBoth={vi.fn()}
            onDiscardConflictCopy={vi.fn()}
            onCreateFolder={vi.fn()}
            onRenameFolder={vi.fn()}
            onDeleteFolder={vi.fn()}
            onCreateTag={vi.fn()}
            onUpdateSettings={vi.fn()}
            onChangeMasterPassword={vi.fn()}
            onDeleteAccount={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const vaultTab = screen.getByRole("button", { name: "Vault" });
    const genTab = screen.getByRole("button", { name: "Generator" });
    expect(vaultTab.getAttribute("aria-current")).toBe("page");
    expect(genTab.getAttribute("aria-current")).toBeNull();

    // Switch to Generator tab, then press Ctrl+K
    fireEvent.click(genTab);
    await waitFor(() => {
      expect(genTab.getAttribute("aria-current")).toBe("page");
    });

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    await waitFor(() => {
      const searchInput = screen.getByPlaceholderText(/Search vault/i);
      expect(document.activeElement).toBe(searchInput);
    });
  });

  it("supports uploading encrypted account screenshots, lightbox zoom, and searching by screenshot caption", async () => {
    const pngBytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      ),
      (c) => c.charCodeAt(0),
    );
    const file = new File([pngBytes], "valorant-inventory.png", { type: "image/png" });

    function GalleryHost() {
      const [images, setImages] = useState<
        Array<{ id: string; dataUrl: string; caption: string; addedAt: string }>
      >([]);
      return (
        <I18nProvider>
          <ItemImagesEditor images={images} onChange={setImages} />
          <ItemImagesGallery images={images} itemName="Valorant Main" />
        </I18nProvider>
      );
    }

    render(<GalleryHost />);

    const input = screen.getByTestId("item-image-input") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId("editor-image-0")).toBeTruthy();
      expect(screen.getByTestId("detail-image-0")).toBeTruthy();
    });

    // Click detail thumbnail to open lightbox dialog
    fireEvent.click(screen.getByTestId("detail-image-0"));
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    // Caption search finds accounts by their inventory screenshot captions
    const sampleItem = {
      id: "22222222-2222-4222-8222-222222222201",
      vaultId: "11111111-1111-4111-8111-111111111111",
      folderId: null,
      tagIds: [],
      type: "login" as const,
      name: "Alt Account #3",
      username: "gamer_alt3",
      password: "secret",
      urls: [],
      favorite: false,
      note: "",
      customFields: [],
      images: [
        {
          id: "img-1",
          dataUrl:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          caption: "Butterfly Knife & Prime Vandal",
          addedAt: "2026-12-08T00:00:00.000Z",
        },
      ],
      createdAt: "2026-12-08T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
    };
    expect(itemMatchesSearch(sampleItem, "butterfly")).toBe(true);
    expect(itemMatchesSearch(sampleItem, "nonexistent")).toBe(false);
  });

  it("displays linked website logos (with fallback) and rich account metadata in ItemList", async () => {
    const folders: DecryptedFolderEntry[] = [
      {
        folder: {
          id: "33333333-3333-4333-8333-333333333301",
          vaultId: "11111111-1111-4111-8111-111111111111",
          name: "Chess",
          parentId: null,
          createdAt: "2026-12-08T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
        revision: 1,
        syncSeq: 1,
        deletedAt: null,
      },
    ];

    const entries: DecryptedItemEntry[] = [
      {
        item: {
          id: "44444444-4444-4444-8444-444444444401",
          vaultId: "11111111-1111-4111-8111-111111111111",
          folderId: folders[0]!.folder.id,
          tagIds: [],
          type: "login",
          name: "Grandmaster Alt",
          username: "player@example.com",
          password: "secret",
          urls: ["https://www.chess.com/login"],
          totp: "JBSWY3DPEHPK3PXP",
          favorite: true,
          note: "",
          customFields: [],
          createdAt: "2026-12-08T00:00:00.000Z",
          updatedAt: new Date().toISOString(),
        },
        revision: 1,
        syncSeq: 1,
        deletedAt: null,
      },
    ];

    render(
      <I18nProvider locale="en">
        <ItemList
          items={entries}
          folders={folders}
          selectedItemId={entries[0]!.item.id}
          onSelectItem={vi.fn()}
          searchQuery=""
          onSearchChange={vi.fn()}
          sortField="name"
          sortDirection="asc"
          onSortFieldChange={vi.fn()}
          onToggleSortDirection={vi.fn()}
        />
      </I18nProvider>,
    );

    // Rich account metadata: title, email/username, domain, folder, 2FA badge
    expect(screen.getByText("Grandmaster Alt")).toBeTruthy();
    expect(screen.getByText("player@example.com")).toBeTruthy();
    expect(screen.getByText("chess.com")).toBeTruthy();
    expect(screen.getByText("Chess")).toBeTruthy();
    expect(screen.getByText("2FA")).toBeTruthy();

    // Website logo renders from Google S2, falls back to DuckDuckGo on error, then initials
    const logo = screen.getByAltText("www.chess.com logo") as HTMLImageElement;
    expect(logo.src).toContain("google.com/s2/favicons?domain=chess.com&sz=64");

    fireEvent.error(logo);
    await waitFor(() => {
      const fallback = screen.getByAltText("www.chess.com logo") as HTMLImageElement;
      expect(fallback.src).toContain("icons.duckduckgo.com/ip3/chess.com.ico");
    });

    fireEvent.error(screen.getByAltText("www.chess.com logo"));
    await waitFor(() => {
      expect(screen.queryByAltText("www.chess.com logo")).toBeNull();
      expect(screen.getByText("GA")).toBeTruthy();
    });
  });

  it("renders Apple Glass as the sole default UI without UI style switcher controls", async () => {
    const sampleEntries: DecryptedItemEntry[] = [
      {
        item: {
          id: "55555555-5555-4555-8555-555555555501",
          vaultId: "11111111-1111-4111-8111-111111111111",
          folderId: null,
          tagIds: [],
          type: "login",
          name: "Halvard Bank",
          username: "user@example.com",
          password: "VeryStrongUniquePassword!2026",
          urls: ["https://halvardbank.com"],
          favorite: false,
          note: "Desk drawer card reader",
          customFields: [],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
        revision: 1,
        syncSeq: 1,
        deletedAt: null,
      },
    ];

    const { container } = render(
      <I18nProvider locale="en">
        <ToastProvider>
          <VaultShell
            vaultId="11111111-1111-4111-8111-111111111111"
            email="test@vaultkey.app"
            currentKeys={DUMMY_KEYS}
            items={sampleEntries}
            folders={[]}
            tags={[]}
            settings={DEFAULT_SETTINGS}
            isOnline={true}
            isSyncing={false}
            pendingMutationsCount={0}
            clipboardStatus={{ active: false, remainingSeconds: 0, digest: null }}
            onSyncNow={vi.fn()}
            onLock={vi.fn()}
            onCopySecret={vi.fn()}
            onSaveItem={vi.fn()}
            onMoveToTrash={vi.fn()}
            onRestoreItem={vi.fn()}
            onPermanentDeleteItem={vi.fn()}
            onKeepConflictBoth={vi.fn()}
            onDiscardConflictCopy={vi.fn()}
            onCreateFolder={vi.fn()}
            onRenameFolder={vi.fn()}
            onDeleteFolder={vi.fn()}
            onCreateTag={vi.fn()}
            onUpdateSettings={vi.fn()}
            onChangeMasterPassword={vi.fn()}
            onDeleteAccount={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    // Apple Glass spatial stage and category tiles are always active; switcher is removed
    expect(container.querySelector(".vk-glass-stage")).toBeTruthy();
    expect(screen.queryByTestId("ui-style-switcher")).toBeNull();
    expect(screen.getByText("Passwords")).toBeTruthy();

    fireEvent.click(screen.getByTestId("vault-item-55555555-5555-4555-8555-555555555501"));
    await waitFor(() => {
      expect(screen.getByText("Account Options")).toBeTruthy();
    });
  });

  it("renders macOS traffic-light window controls and invokes close, minimize, and maximize", () => {
    const onClose = vi.fn();
    const onMinimize = vi.fn();
    const onToggleMaximize = vi.fn();

    render(
      <I18nProvider locale="en">
        <ToastProvider>
          <VaultShell
            vaultId="11111111-1111-4111-8111-111111111111"
            email="test@vaultkey.app"
            currentKeys={DUMMY_KEYS}
            items={[]}
            folders={[]}
            tags={[]}
            settings={DEFAULT_SETTINGS}
            isOnline={true}
            isSyncing={false}
            pendingMutationsCount={0}
            clipboardStatus={{ active: false, remainingSeconds: 0, digest: null }}
            windowControls={{ onClose, onMinimize, onToggleMaximize }}
            onSyncNow={vi.fn()}
            onLock={vi.fn()}
            onCopySecret={vi.fn()}
            onSaveItem={vi.fn()}
            onMoveToTrash={vi.fn()}
            onRestoreItem={vi.fn()}
            onPermanentDeleteItem={vi.fn()}
            onKeepConflictBoth={vi.fn()}
            onDiscardConflictCopy={vi.fn()}
            onCreateFolder={vi.fn()}
            onRenameFolder={vi.fn()}
            onDeleteFolder={vi.fn()}
            onCreateTag={vi.fn()}
            onUpdateSettings={vi.fn()}
            onChangeMasterPassword={vi.fn()}
            onDeleteAccount={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByLabelText("Close window"));
    fireEvent.click(screen.getByLabelText("Minimize window"));
    fireEvent.click(screen.getByLabelText("Maximize or restore window"));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onMinimize).toHaveBeenCalledTimes(1);
    expect(onToggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("allows dragging split pane dividers to widen/narrow Sidebar and Account List and double-click to reset", () => {
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    const onUpdateSettings = vi.fn();

    const { container } = render(
      <I18nProvider locale="en">
        <ToastProvider>
          <VaultShell
            vaultId="11111111-1111-4111-8111-111111111111"
            email="test@vaultkey.app"
            currentKeys={DUMMY_KEYS}
            items={[]}
            folders={[]}
            tags={[]}
            settings={DEFAULT_SETTINGS}
            isOnline={true}
            isSyncing={false}
            pendingMutationsCount={0}
            clipboardStatus={{ active: false, remainingSeconds: 0, digest: null }}
            onSyncNow={vi.fn()}
            onLock={vi.fn()}
            onCopySecret={vi.fn()}
            onSaveItem={vi.fn()}
            onMoveToTrash={vi.fn()}
            onRestoreItem={vi.fn()}
            onPermanentDeleteItem={vi.fn()}
            onKeepConflictBoth={vi.fn()}
            onDiscardConflictCopy={vi.fn()}
            onCreateFolder={vi.fn()}
            onRenameFolder={vi.fn()}
            onDeleteFolder={vi.fn()}
            onCreateTag={vi.fn()}
            onUpdateSettings={onUpdateSettings}
            onChangeMasterPassword={vi.fn()}
            onDeleteAccount={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const stage = container.querySelector(".vk-glass-stage") as HTMLElement;
    const sidebarDivider = screen.getByTestId("divider-sidebar");
    const listDivider = screen.getByTestId("divider-list");

    // Drag sidebar wider (+44px: 256 -> 300)
    fireEvent.mouseDown(sidebarDivider, { button: 0, clientX: 256 });
    fireEvent.mouseMove(window, { clientX: 300 });
    fireEvent.mouseUp(window, { clientX: 300 });

    expect(stage.style.getPropertyValue("--vk-sidebar-w")).toBe("300px");
    expect(onUpdateSettings).toHaveBeenCalledWith({ sidebarWidth: 300 });

    // Drag account list narrower (-60px: 380 -> 320)
    fireEvent.mouseDown(listDivider, { button: 0, clientX: 680 });
    fireEvent.mouseMove(window, { clientX: 620 });
    fireEvent.mouseUp(window, { clientX: 620 });

    expect(stage.style.getPropertyValue("--vk-list-w")).toBe("320px");
    expect(onUpdateSettings).toHaveBeenCalledWith({ listWidth: 320 });

    // Double-click resets list width back to default 380px
    fireEvent.doubleClick(listDivider);
    expect(stage.style.getPropertyValue("--vk-list-w")).toBe("380px");
    expect(onUpdateSettings).toHaveBeenCalledWith({ listWidth: 380 });
  });

  it("supports Google/Gmail sign-in method, clickable linked provider account reference, and reverse backlinks", async () => {
    const gmailId = "66666666-6666-4666-8666-666666666601";
    const chessId = "66666666-6666-4666-8666-666666666602";
    const onCopySecret = vi.fn();

    const entries: DecryptedItemEntry[] = [
      {
        item: {
          id: gmailId,
          vaultId: "11111111-1111-4111-8111-111111111111",
          folderId: null,
          tagIds: [],
          type: "login",
          name: "Main Gmail",
          username: "gamer@gmail.com",
          password: "GmailMasterPassword!2026",
          urls: ["https://mail.google.com"],
          favorite: false,
          note: "",
          customFields: [],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
        revision: 1,
        syncSeq: 1,
        deletedAt: null,
      },
      {
        item: {
          id: chessId,
          vaultId: "11111111-1111-4111-8111-111111111111",
          folderId: null,
          tagIds: [],
          type: "login",
          loginMethod: "google",
          linkedAccountId: gmailId,
          name: "Chess Alt",
          username: "",
          password: "",
          urls: ["https://chess.com"],
          favorite: false,
          note: "",
          customFields: [],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
        revision: 1,
        syncSeq: 2,
        deletedAt: null,
      },
    ];

    // Search finds Google Login accounts by "gmail" or linked Gmail email
    expect(itemMatchesSearch(entries[1]!.item, "gmail", entries)).toBe(true);
    expect(itemMatchesSearch(entries[1]!.item, "gamer@gmail.com", entries)).toBe(true);

    render(
      <I18nProvider locale="en">
        <ToastProvider>
          <VaultShell
            vaultId="11111111-1111-4111-8111-111111111111"
            email="test@vaultkey.app"
            currentKeys={DUMMY_KEYS}
            items={entries}
            folders={[]}
            tags={[]}
            settings={DEFAULT_SETTINGS}
            isOnline={true}
            isSyncing={false}
            pendingMutationsCount={0}
            clipboardStatus={{ active: false, remainingSeconds: 0, digest: null }}
            onSyncNow={vi.fn()}
            onLock={vi.fn()}
            onCopySecret={onCopySecret}
            onSaveItem={vi.fn()}
            onMoveToTrash={vi.fn()}
            onRestoreItem={vi.fn()}
            onPermanentDeleteItem={vi.fn()}
            onKeepConflictBoth={vi.fn()}
            onDiscardConflictCopy={vi.fn()}
            onCreateFolder={vi.fn()}
            onRenameFolder={vi.fn()}
            onDeleteFolder={vi.fn()}
            onCreateTag={vi.fn()}
            onUpdateSettings={vi.fn()}
            onChangeMasterPassword={vi.fn()}
            onDeleteAccount={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    // Account list shows Google badge and resolves linked Gmail subtitle
    expect(screen.getByText("via gamer@gmail.com")).toBeTruthy();

    // Open Chess Alt -> shows Google Login reference card with Copy Password & Open account
    fireEvent.click(screen.getByTestId(`vault-item-${chessId}`));
    await waitFor(() => {
      expect(screen.getByTestId("sso-reference-card")).toBeTruthy();
      expect(screen.getByText("Signed in with Google / Gmail Login")).toBeTruthy();
    });

    // 1-click copy linked Gmail password without duplicating it on the site entry
    fireEvent.click(screen.getByText("Copy password"));
    expect(onCopySecret).toHaveBeenCalledWith("Google Password", "GmailMasterPassword!2026");

    // Click "Open account" -> jumps directly to Main Gmail and shows reverse backlinks
    fireEvent.click(screen.getByTestId("open-linked-account"));
    await waitFor(() => {
      expect(screen.getByTestId("used-by-accounts-card")).toBeTruthy();
      expect(screen.getByText("Used to sign in to (1)")).toBeTruthy();
    });
  });
});
