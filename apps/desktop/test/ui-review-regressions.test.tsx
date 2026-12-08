import type { PasswordGeneratorOptions, SyncUserKeys } from "@vaultkey/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  I18nProvider,
  ItemImagesEditor,
  ItemImagesGallery,
  MorphCopyButton,
  PasswordGeneratorPanel,
  ToastProvider,
  VaultShell,
  itemMatchesSearch,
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
});
