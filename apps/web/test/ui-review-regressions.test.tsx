import type { PasswordGeneratorOptions, SyncUserKeys } from "@vaultkey/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  I18nProvider,
  MorphCopyButton,
  PasswordGeneratorPanel,
  ToastProvider,
  VaultShell,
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
});
