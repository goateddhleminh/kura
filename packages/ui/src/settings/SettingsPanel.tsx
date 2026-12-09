import type { ChangePasswordRequest, DeleteAccountRequest, SyncUserKeys } from "@vaultkey/core";
import { Download, KeyRound, ShieldAlert, Trash2 } from "lucide-react";
import React, { useState } from "react";
import { ChangePasswordModal } from "../auth/ChangePasswordModal.js";
import { DeleteAccountModal } from "../auth/DeleteAccountModal.js";
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../components/index.js";
import { downloadEmergencyKitPdf } from "../emergency-kit/pdf.js";
import { PasswordGeneratorPanel } from "../generator/PasswordGeneratorPanel.js";
import { useTranslation, type Locale } from "../i18n/I18nProvider.js";
import type { UiStyle, UserSettings } from "../platform/types.js";
import { useTheme, type ThemeMode } from "../theme/ThemeProvider.js";

export interface SettingsPanelProps {
  email: string;
  currentKeys: SyncUserKeys;
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void> | void;
  onChangeMasterPassword: (payload: ChangePasswordRequest) => Promise<{ keyVersion: number }>;
  onDeleteAccount: (payload: DeleteAccountRequest) => Promise<void>;
  screenCaptureSupported?: boolean;
  biometricsAvailable?: boolean;
  biometricsEnabled?: boolean;
  onToggleBiometrics?: (enabled: boolean) => Promise<void>;
  renderImportExportSlot?: () => React.ReactNode;
  renderSecurity2faSlot?: () => React.ReactNode;
}

export function SettingsPanel({
  email,
  currentKeys,
  settings,
  onUpdateSettings,
  onChangeMasterPassword,
  onDeleteAccount,
  screenCaptureSupported = false,
  biometricsAvailable = false,
  biometricsEnabled = false,
  onToggleBiometrics,
  renderImportExportSlot,
  renderSecurity2faSlot,
}: SettingsPanelProps) {
  const { locale, setLocale, t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [kitRecoveryInput, setKitRecoveryInput] = useState("");

  const handleThemeChange = (next: ThemeMode) => {
    setTheme(next);
    void onUpdateSettings({ theme: next });
  };

  const handleLocaleChange = (next: Locale) => {
    setLocale(next);
    void onUpdateSettings({ locale: next });
  };

  return (
    <div className="h-full overflow-y-auto bg-[var(--vk-bg-subtle)] p-6 sm:p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <h2 className="text-xl font-semibold tracking-tight text-[var(--vk-fg)]">
          {t("settings.title")}
        </h2>

        <Tabs defaultValue="general" className="space-y-4">
          <TabsList className="flex flex-wrap">
            <TabsTrigger value="general">{t("settings.tabGeneral")}</TabsTrigger>
            <TabsTrigger value="account">{t("settings.tabAccount")}</TabsTrigger>
            {renderImportExportSlot ? (
              <TabsTrigger value="importExport">{t("settings.tabImportExport")}</TabsTrigger>
            ) : null}
            {renderSecurity2faSlot ? (
              <TabsTrigger value="security2fa">{t("settings.tabSecurity2fa")}</TabsTrigger>
            ) : null}
          </TabsList>

          <TabsContent value="general" className="space-y-4">
            <Card className="p-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="set-autolock">{t("settings.autoLockLabel")}</Label>
                  <Select
                    id="set-autolock"
                    value={String(settings.autoLockMinutes)}
                    onChange={(e) =>
                      void onUpdateSettings({ autoLockMinutes: Number(e.target.value) })
                    }
                  >
                    <option value="1">{t("settings.autoLockMinutes", { minutes: 1 })}</option>
                    <option value="5">{t("settings.autoLockMinutes", { minutes: 5 })}</option>
                    <option value="15">{t("settings.autoLockMinutes", { minutes: 15 })}</option>
                    <option value="30">{t("settings.autoLockMinutes", { minutes: 30 })}</option>
                    <option value="60">{t("settings.autoLockMinutes", { minutes: 60 })}</option>
                    <option value="0">{t("settings.autoLockNever")}</option>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="set-clipboard">{t("settings.clipboardClearLabel")}</Label>
                  <Select
                    id="set-clipboard"
                    value={String(settings.clipboardClearSeconds)}
                    onChange={(e) =>
                      void onUpdateSettings({ clipboardClearSeconds: Number(e.target.value) })
                    }
                  >
                    <option value="10">{t("settings.clipboardSeconds", { seconds: 10 })}</option>
                    <option value="30">{t("settings.clipboardSeconds", { seconds: 30 })}</option>
                    <option value="60">{t("settings.clipboardSeconds", { seconds: 60 })}</option>
                    <option value="120">{t("settings.clipboardSeconds", { seconds: 120 })}</option>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="set-theme">{t("settings.themeLabel")}</Label>
                  <Select
                    id="set-theme"
                    value={theme}
                    onChange={(e) => handleThemeChange(e.target.value as ThemeMode)}
                  >
                    <option value="dark">{t("settings.themeDark")}</option>
                    <option value="light">{t("settings.themeLight")}</option>
                    <option value="system">{t("settings.themeSystem")}</option>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="set-locale">{t("settings.languageLabel")}</Label>
                  <Select
                    id="set-locale"
                    value={locale}
                    onChange={(e) => handleLocaleChange(e.target.value as Locale)}
                  >
                    <option value="en">{t("settings.langEn")}</option>
                    <option value="vi">{t("settings.langVi")}</option>
                  </Select>
                </div>

                <div className="sm:col-span-2">
                  <Label htmlFor="set-ui-style">
                    {locale === "vi" ? "Giao diện (UI Style)" : "Interface Style"}
                  </Label>
                  <Select
                    id="set-ui-style"
                    value={settings.uiStyle ?? "minimal"}
                    onChange={(e) => void onUpdateSettings({ uiStyle: e.target.value as UiStyle })}
                  >
                    <option value="minimal">
                      {locale === "vi"
                        ? "UI 1 — Tối giản tinh gọn (Minimal Editorial)"
                        : "UI 1 — Minimal Editorial (Clean Mac Vault)"}
                    </option>
                    <option value="glass">
                      {locale === "vi"
                        ? "UI 2 — Kính mờ Apple Glass (Translucent)"
                        : "UI 2 — Apple Glass (Translucent Spatial Material)"}
                    </option>
                    <option value="classic">
                      {locale === "vi"
                        ? "Classic (Mặc định ban đầu)"
                        : "Classic (Original VaultKey)"}
                    </option>
                  </Select>
                </div>
              </div>

              {screenCaptureSupported ? (
                <div className="flex items-center justify-between gap-4 border-t border-[var(--vk-border)] pt-4">
                  <div>
                    <div className="text-sm font-medium">{t("settings.screenCaptureLabel")}</div>
                    <div className="text-xs text-[var(--vk-fg-muted)]">
                      {t("settings.screenCaptureDescription")}
                    </div>
                  </div>
                  <Switch
                    checked={settings.screenCaptureProtection}
                    onCheckedChange={(checked) =>
                      void onUpdateSettings({ screenCaptureProtection: checked })
                    }
                  />
                </div>
              ) : null}

              {biometricsAvailable && onToggleBiometrics ? (
                <div className="flex items-center justify-between gap-4 border-t border-[var(--vk-border)] pt-4">
                  <div>
                    <div className="text-sm font-medium">{t("settings.biometricsLabel")}</div>
                    <div className="text-xs text-[var(--vk-fg-muted)]">
                      {t("settings.biometricsDescription")}
                    </div>
                  </div>
                  <Switch
                    checked={biometricsEnabled}
                    onCheckedChange={(checked) => void onToggleBiometrics(checked)}
                  />
                </div>
              ) : null}
            </Card>

            <Card className="p-5 space-y-3">
              <div className="text-sm font-semibold">{t("settings.defaultGeneratorLabel")}</div>
              <PasswordGeneratorPanel
                defaultOptions={settings.defaultGeneratorOptions}
                onOptionsChange={(opts) => void onUpdateSettings({ defaultGeneratorOptions: opts })}
              />
            </Card>
          </TabsContent>

          <TabsContent value="account" className="space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">{t("auth.changePasswordTitle")}</div>
                  <p className="text-xs text-[var(--vk-fg-muted)]">
                    {t("auth.changePasswordDescription")}
                  </p>
                </div>
                <Button type="button" variant="secondary" onClick={() => setChangePwOpen(true)}>
                  <KeyRound className="h-4 w-4" />
                  {t("auth.changePasswordAction")}
                </Button>
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <div className="text-sm font-semibold">{t("settings.emergencyKitSection")}</div>
              <p className="text-xs text-[var(--vk-fg-muted)]">{t("settings.emergencyKitHint")}</p>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={kitRecoveryInput}
                  onChange={(e) => setKitRecoveryInput(e.target.value)}
                  placeholder={t("auth.recoveryKeyPlaceholder")}
                  className="flex-1 font-mono uppercase"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    downloadEmergencyKitPdf({
                      email,
                      recoveryKey:
                        kitRecoveryInput.trim() || "(Enter your saved Recovery Key here)",
                      locale,
                    })
                  }
                >
                  <Download className="h-4 w-4" />
                  {t("emergencyKit.downloadPdf")}
                </Button>
              </div>
            </Card>

            <Card className="border-[var(--vk-danger)]/30 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--vk-danger)]">
                <ShieldAlert className="h-4 w-4" />
                {t("auth.deleteAccountTitle")}
              </div>
              <p className="text-xs text-[var(--vk-fg-muted)]">{t("auth.deleteAccountWarning")}</p>
              <Button type="button" variant="danger" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="h-4 w-4" />
                {t("auth.deleteAccountConfirm")}
              </Button>
            </Card>
          </TabsContent>

          {renderImportExportSlot ? (
            <TabsContent value="importExport">{renderImportExportSlot()}</TabsContent>
          ) : null}

          {renderSecurity2faSlot ? (
            <TabsContent value="security2fa">{renderSecurity2faSlot()}</TabsContent>
          ) : null}
        </Tabs>

        <ChangePasswordModal
          open={changePwOpen}
          onOpenChange={setChangePwOpen}
          email={email}
          currentKeys={currentKeys}
          onSubmitChange={onChangeMasterPassword}
        />

        <DeleteAccountModal
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          currentKeys={currentKeys}
          onDeleteAccount={onDeleteAccount}
        />
      </div>
    </div>
  );
}
