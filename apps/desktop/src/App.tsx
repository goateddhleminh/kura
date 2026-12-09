import {
  I18nProvider,
  ImportExportWizard,
  ItemVersionsDrawer,
  LoginForm,
  MacWindowControls,
  Security2FA,
  Select,
  SessionsPanel,
  SignupForm,
  ThemeProvider,
  ToastProvider,
  TotpDisplay,
  UnlockScreen,
  VaultShell,
  WatchtowerDashboard,
  useTheme,
  useToast,
  useTranslation,
  type Locale,
  type ThemeMode,
  type WindowControls,
} from "@vaultkey/ui";
import React, { useEffect, useMemo, useState } from "react";
import {
  createDesktopPlatformAdapter,
  type DesktopPlatformAdapter,
} from "./adapters/DesktopPlatformAdapter.js";
import { DesktopApiClient } from "./api/desktopClient.js";
import { DesktopVaultController, useDesktopVaultController } from "./state/desktopVaultStore.js";
import { createDefaultTauriBridge } from "./tauri/bridge.js";

function AuthShellToolbar({
  windowControls,
  onThemeChange,
  onLocaleChange,
}: {
  windowControls: WindowControls;
  onThemeChange: (theme: ThemeMode) => void;
  onLocaleChange: (locale: Locale) => void;
}) {
  const { theme, setTheme } = useTheme();
  const { locale, setLocale } = useTranslation();

  const handleBarMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !windowControls.onStartDragging) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, select, input, a")) return;
    windowControls.onStartDragging();
  };

  return (
    <div
      data-tauri-drag-region
      onMouseDown={handleBarMouseDown}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("button, select, input, a")) return;
        windowControls.onToggleMaximize();
      }}
      className="absolute inset-x-0 top-0 z-20 flex h-12 select-none items-center justify-between px-4"
    >
      <MacWindowControls controls={windowControls} />
      <div className="flex items-center gap-2">
        <Select
          aria-label="Theme"
          value={theme}
          onChange={(e) => {
            const next = e.target.value as ThemeMode;
            setTheme(next);
            onThemeChange(next);
          }}
          className="h-8 w-auto text-xs"
        >
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">System</option>
        </Select>
        <Select
          aria-label="Language"
          value={locale}
          onChange={(e) => {
            const next = e.target.value as Locale;
            setLocale(next);
            onLocaleChange(next);
          }}
          className="h-8 w-auto text-xs"
        >
          <option value="en">EN</option>
          <option value="vi">VI</option>
        </Select>
      </div>
    </div>
  );
}

function VaultKeyDesktopContent({
  api,
  platform,
  controller,
  windowControls,
}: {
  api: DesktopApiClient;
  platform: DesktopPlatformAdapter;
  controller: DesktopVaultController;
  windowControls: WindowControls;
}) {
  const snapshot = useDesktopVaultController(controller);
  const { t } = useTranslation();
  const { notify } = useToast();
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");

  if (snapshot.authState === "loading") {
    return (
      <div className="vk-auth-ground flex min-h-screen items-center justify-center text-sm text-[var(--vk-fg-muted)]">
        {t("app.loading")}
      </div>
    );
  }

  if (snapshot.authState === "unauthenticated") {
    return (
      <div className="vk-auth-ground relative flex h-screen flex-col items-center overflow-y-auto px-4 py-14">
        <AuthShellToolbar
          windowControls={windowControls}
          onThemeChange={(theme) => void controller.updateSettings({ theme })}
          onLocaleChange={(locale) => void controller.updateSettings({ locale })}
        />
        <div className="my-auto flex w-full justify-center">
          {authMode === "login" ? (
            <LoginForm
              deviceName={platform.deviceName}
              deviceType="desktop"
              platformName={platform.platformName}
              onSwitchToSignup={() => setAuthMode("signup")}
              handlers={{
                prelogin: (email) => controller.prelogin(email),
                login: (payload) => controller.login(payload),
                verifyMfa: (payload) => api.verifyMfa(payload),
                getWebAuthnLoginOptions: (mfaToken) => api.getWebAuthnLoginOptions(mfaToken),
                onAuthenticated: (auth, vaultKey) => controller.handleAuthenticated(auth, vaultKey),
              }}
            />
          ) : (
            <SignupForm
              deviceName={platform.deviceName}
              deviceType="desktop"
              platformName={platform.platformName}
              onSwitchToLogin={() => setAuthMode("login")}
              onCopySecret={(_label, value) => controller.copySecret(value)}
              onRegister={async ({ registerRequest, vaultKey }) => {
                const auth = await controller.registerAndHoldVaultKey(registerRequest, vaultKey);
                return { email: auth.user.email };
              }}
              onComplete={() => controller.finalizeSignupToVault()}
            />
          )}
        </div>
      </div>
    );
  }

  if (snapshot.authState === "locked" && snapshot.accountMeta) {
    const canBiometricUnlock =
      snapshot.biometricsAvailable &&
      snapshot.biometricsEnabled &&
      !snapshot.requiresMasterPassword;

    return (
      <div className="vk-auth-ground relative flex h-screen flex-col items-center overflow-y-auto px-4 py-14">
        <AuthShellToolbar
          windowControls={windowControls}
          onThemeChange={(theme) => void controller.updateSettings({ theme })}
          onLocaleChange={(locale) => void controller.updateSettings({ locale })}
        />
        <div className="my-auto flex w-full justify-center">
          <UnlockScreen
            email={snapshot.accountMeta.email}
            keys={snapshot.accountMeta.keys}
            biometricsAvailable={canBiometricUnlock}
            onUnlock={(vaultKey) => controller.unlockWithVaultKey(vaultKey)}
            onBiometricUnlock={
              canBiometricUnlock ? () => controller.unlockWithBiometrics() : undefined
            }
            onSignOut={() => controller.signOut()}
          />
        </div>
      </div>
    );
  }

  if (!snapshot.accountMeta) {
    return null;
  }

  return (
    <VaultShell
      vaultId={snapshot.accountMeta.personalVaultId}
      email={snapshot.accountMeta.email}
      currentKeys={snapshot.accountMeta.keys}
      items={snapshot.items}
      folders={snapshot.folders}
      tags={snapshot.tags}
      settings={snapshot.settings}
      isOnline={snapshot.isOnline}
      isSyncing={snapshot.isSyncing}
      pendingMutationsCount={snapshot.pendingMutationsCount}
      clipboardStatus={snapshot.clipboardStatus}
      faviconAdapter={platform.favicon}
      windowControls={windowControls}
      screenCaptureSupported={snapshot.screenCaptureSupported}
      biometricsAvailable={snapshot.biometricsAvailable}
      biometricsEnabled={snapshot.biometricsEnabled}
      onToggleBiometrics={async (enabled) => {
        try {
          await controller.toggleBiometrics(enabled);
        } catch (err) {
          notify(err instanceof Error ? err.message : t("app.error"), "error");
        }
      }}
      onSyncNow={() => controller.syncNow()}
      onLock={() => controller.lock()}
      onCopySecret={(_label, value) => controller.copySecret(value)}
      onSaveItem={(item, isNew) => controller.saveItem(item, isNew)}
      onMoveToTrash={(entry) => controller.moveToTrash(entry)}
      onRestoreItem={(entry) => controller.restoreItem(entry)}
      onPermanentDeleteItem={(entry) => controller.permanentDeleteItem(entry)}
      onKeepConflictBoth={(item) => controller.keepConflictBoth(item)}
      onDiscardConflictCopy={(item) => controller.discardConflictCopy(item)}
      onCreateFolder={(name) => controller.createFolder(name)}
      onRenameFolder={(folderId, name) => controller.renameFolder(folderId, name)}
      onDeleteFolder={(folderId) => controller.deleteFolder(folderId)}
      onCreateTag={(name) => controller.createTag(name)}
      onUpdateSettings={(patch) => controller.updateSettings(patch)}
      onChangeMasterPassword={(payload) => controller.changeMasterPassword(payload)}
      onDeleteAccount={(payload) => controller.deleteAccount(payload)}
      renderWatchtowerTab={() => (
        <WatchtowerDashboard
          items={snapshot.items}
          isOnline={snapshot.isOnline}
          onCheckHibpPrefix={(prefix5) => controller.checkHibpPrefix(prefix5)}
        />
      )}
      renderImportExportTab={() => (
        <ImportExportWizard
          vaultId={snapshot.accountMeta!.personalVaultId}
          email={snapshot.accountMeta!.email}
          currentKeys={snapshot.accountMeta!.keys}
          items={snapshot.items}
          folders={snapshot.folders}
          tags={snapshot.tags}
          onImportVault={({ folders, tags, items }) =>
            controller.importParsedVault(folders, items, tags)
          }
        />
      )}
      renderSecurity2faSlot={() => (
        <div className="space-y-4">
          <Security2FA
            currentKeys={snapshot.accountMeta!.keys}
            isOnline={snapshot.isOnline}
            webauthnSupported={Boolean(platform.webauthn?.isSupported())}
            onCopySecret={(_label, value) => controller.copySecret(value)}
            handlers={{
              setupTotp: () => api.setupTotp2fa(),
              verifyTotp: (code) => api.verifyTotp2fa(code),
              disableTotp: (payload) => api.disableTotp2fa(payload),
              regenerateBackupCodes: (authKey) => api.regenerateBackupCodes(authKey),
              listWebAuthn: () => api.listWebAuthnCredentials(),
              getWebAuthnRegisterOptions: () => api.getWebAuthnRegisterOptions(),
              createWebAuthnCredential: platform.webauthn
                ? (opts) => platform.webauthn!.createCredential(opts)
                : undefined,
              verifyWebAuthnRegister: (payload) => api.verifyWebAuthnRegister(payload),
              deleteWebAuthn: (id) => api.deleteWebAuthnCredential(id),
            }}
          />
          <SessionsPanel
            isOnline={snapshot.isOnline}
            onListSessions={() => api.listSessions()}
            onRevokeSession={(id) => api.revokeSession(id)}
            onRevokeOtherSessions={() => api.revokeOtherSessions()}
          />
        </div>
      )}
      renderTotpSlot={(loginItem) =>
        loginItem.totp ? (
          <TotpDisplay
            totp={loginItem.totp}
            onCopySecret={(label, code) =>
              controller.copySecret(code).then(() => {
                notify(t("vault.copiedField", { field: label }), "success");
              })
            }
          />
        ) : null
      }
      renderVersionHistorySlot={(entry) => (
        <ItemVersionsDrawer
          entry={entry}
          isOnline={snapshot.isOnline}
          onLoadVersions={(e) => controller.decryptItemVersions(e.item)}
          onRestoreVersion={(restored) => controller.restoreItemVersion(restored)}
        />
      )}
    />
  );
}

export function App() {
  const { api, platform, controller, windowControls } = useMemo(() => {
    const bridge = createDefaultTauriBridge();
    let ctrl: DesktopVaultController | null = null;
    const apiClient = new DesktopApiClient({
      bridge,
      onSessionExpired: () => {
        void ctrl?.lock();
      },
    });
    const desktopPlatform = createDesktopPlatformAdapter(apiClient, bridge);
    ctrl = new DesktopVaultController(apiClient, desktopPlatform);
    const controls: WindowControls = {
      onClose: () => {
        void bridge.invoke("window_close").catch(() => undefined);
      },
      onMinimize: () => {
        void bridge.invoke("window_minimize").catch(() => undefined);
      },
      onToggleMaximize: () => {
        void bridge.invoke("window_toggle_maximize").catch(() => undefined);
      },
      onStartDragging: () => {
        void bridge.invoke("window_start_dragging").catch(() => undefined);
      },
    };
    return {
      api: apiClient,
      platform: desktopPlatform,
      controller: ctrl,
      windowControls: controls,
    };
  }, []);

  const snapshot = useDesktopVaultController(controller);

  useEffect(() => {
    void controller.initialize();
    return () => controller.dispose();
  }, [controller]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.uiStyle = snapshot.settings.uiStyle ?? "minimal";
    }
  }, [snapshot.settings.uiStyle]);

  return (
    <ThemeProvider
      theme={snapshot.settings.theme}
      onThemeChange={(theme) => void controller.updateSettings({ theme })}
    >
      <I18nProvider
        locale={snapshot.settings.locale}
        onLocaleChange={(locale) => void controller.updateSettings({ locale })}
      >
        <ToastProvider>
          <VaultKeyDesktopContent
            api={api}
            platform={platform}
            controller={controller}
            windowControls={windowControls}
          />
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

export default App;
