import { deriveMasterAndAuthKeys, fromBase64Url, zeroize, type SyncUserKeys } from "@vaultkey/core";
import {
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
} from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  Input,
  Label,
  useToast,
} from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface WebAuthnCredentialDto {
  id: string;
  credentialId: string;
  name: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface Security2FAHandlers {
  setupTotp: () => Promise<{ otpauthUri: string; secret: string }>;
  verifyTotp: (code: string) => Promise<{ enabled: true; backupCodes: string[] }>;
  disableTotp: (payload: { authKey: string; code?: string }) => Promise<{ enabled: false }>;
  regenerateBackupCodes: (authKey: string) => Promise<{ backupCodes: string[] }>;
  listWebAuthn: () => Promise<{ credentials: WebAuthnCredentialDto[] }>;
  getWebAuthnRegisterOptions: () => Promise<{
    challengeId: string;
    options: Record<string, unknown>;
  }>;
  createWebAuthnCredential?: (options: Record<string, unknown>) => Promise<Record<string, unknown>>;
  verifyWebAuthnRegister: (payload: {
    challengeId: string;
    name: string;
    response: Record<string, unknown>;
  }) => Promise<{ credential: Omit<WebAuthnCredentialDto, "lastUsedAt"> }>;
  deleteWebAuthn: (id: string) => Promise<{ ok: true }>;
}

export interface Security2FAProps {
  currentKeys: SyncUserKeys;
  isOnline: boolean;
  webauthnSupported: boolean;
  handlers: Security2FAHandlers;
  onCopySecret?: (label: string, value: string) => Promise<void> | void;
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Security2FA({
  currentKeys,
  isOnline,
  webauthnSupported,
  handlers,
  onCopySecret,
}: Security2FAProps) {
  const { t } = useTranslation();
  const { notify } = useToast();

  // TOTP setup & verification state
  const [pendingSetup, setPendingSetup] = useState<{
    otpauthUri: string;
    secret: string;
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [totpEnabled, setTotpEnabled] = useState<boolean | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);

  // Re-auth modal for Regenerate Backup Codes or Disable TOTP
  const [actionDialog, setActionDialog] = useState<"regenerate" | "disable" | null>(null);
  const [reauthPassword, setReauthPassword] = useState("");
  const [disableTotpCode, setDisableTotpCode] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // WebAuthn state
  const [credentials, setCredentials] = useState<WebAuthnCredentialDto[]>([]);
  const [credsLoading, setCredsLoading] = useState(false);
  const [credsError, setCredsError] = useState<string | null>(null);
  const [newKeyName, setNewKeyName] = useState("");
  const [registeringKey, setRegisteringKey] = useState(false);
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);

  const loadCredentials = useCallback(async () => {
    if (!isOnline) return;
    setCredsLoading(true);
    setCredsError(null);
    try {
      const res = await handlers.listWebAuthn();
      setCredentials(res.credentials);
    } catch (err) {
      setCredsError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setCredsLoading(false);
    }
  }, [handlers, isOnline, t]);

  useEffect(() => {
    void loadCredentials();
  }, [loadCredentials]);

  const copyText = async (label: string, text: string) => {
    if (onCopySecret) {
      await onCopySecret(label, text);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
    }
    notify(t("vault.copiedField", { field: label }), "success");
  };

  const handleStartTotpSetup = async () => {
    setTotpError(null);
    setTotpLoading(true);
    try {
      const setup = await handlers.setupTotp();
      setPendingSetup(setup);
      setVerifyCode("");
      setBackupCodes(null);
    } catch (err) {
      setTotpError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setTotpLoading(false);
    }
  };

  const handleVerifyTotpSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpError(null);
    setTotpLoading(true);
    try {
      const res = await handlers.verifyTotp(verifyCode.trim());
      setTotpEnabled(res.enabled);
      setBackupCodes(res.backupCodes);
      setPendingSetup(null);
      setVerifyCode("");
      notify(t("security2fa.totpEnabledSuccess"), "success");
    } catch (err) {
      setTotpError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setTotpLoading(false);
    }
  };

  const handleConfirmProtectedAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionDialog) return;
    setActionError(null);
    setActionLoading(true);

    let derived: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;
    try {
      derived = await deriveMasterAndAuthKeys(reauthPassword, fromBase64Url(currentKeys.salt), {
        algorithm: currentKeys.kdfAlgorithm,
        memoryKiB: currentKeys.kdfMemoryKiB,
        iterations: currentKeys.kdfIterations,
        parallelism: currentKeys.kdfParallelism,
      });

      if (actionDialog === "regenerate") {
        const res = await handlers.regenerateBackupCodes(derived.authKeyB64);
        setBackupCodes(res.backupCodes);
        setTotpEnabled(true);
        notify(t("security2fa.backupCodesRegenerated"), "success");
      } else {
        await handlers.disableTotp({
          authKey: derived.authKeyB64,
          ...(disableTotpCode.trim() ? { code: disableTotpCode.trim() } : {}),
        });
        setTotpEnabled(false);
        setBackupCodes(null);
        setPendingSetup(null);
        notify(t("security2fa.totpDisabledSuccess"), "success");
      }

      setActionDialog(null);
      setReauthPassword("");
      setDisableTotpCode("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      zeroize(derived?.masterKey, derived?.authKey);
      setActionLoading(false);
    }
  };

  const handleRegisterWebAuthn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handlers.createWebAuthnCredential) return;
    setCredsError(null);
    setRegisteringKey(true);
    try {
      const { challengeId, options } = await handlers.getWebAuthnRegisterOptions();
      const response = await handlers.createWebAuthnCredential(options);
      const name = newKeyName.trim() || t("security2fa.defaultKeyName");
      await handlers.verifyWebAuthnRegister({ challengeId, name, response });
      setNewKeyName("");
      await loadCredentials();
      notify(t("security2fa.webauthnAdded"), "success");
    } catch (err) {
      setCredsError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setRegisteringKey(false);
    }
  };

  const handleDeleteWebAuthn = async (id: string) => {
    setCredsError(null);
    setDeletingKeyId(id);
    try {
      await handlers.deleteWebAuthn(id);
      setCredentials((prev) => prev.filter((c) => c.id !== id));
      notify(t("security2fa.webauthnRemoved"), "success");
    } catch (err) {
      setCredsError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setDeletingKeyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* TOTP Authenticator 2FA */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--vk-accent-soft)] text-[var(--vk-accent)]">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold">{t("security2fa.totpTitle")}</h3>
                {totpEnabled === true ? (
                  <Badge variant="accent">{t("security2fa.enabledBadge")}</Badge>
                ) : totpEnabled === false ? (
                  <Badge variant="muted">{t("security2fa.disabledBadge")}</Badge>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
                {t("security2fa.totpDescription")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!pendingSetup ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!isOnline}
                loading={totpLoading}
                onClick={() => void handleStartTotpSetup()}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {t("security2fa.setupTotp")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!isOnline}
              onClick={() => {
                setActionError(null);
                setReauthPassword("");
                setDisableTotpCode("");
                setActionDialog("regenerate");
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t("security2fa.regenerateBackupCodes")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!isOnline}
              className="text-[var(--vk-danger)]"
              onClick={() => {
                setActionError(null);
                setReauthPassword("");
                setDisableTotpCode("");
                setActionDialog("disable");
              }}
            >
              <ShieldOff className="h-3.5 w-3.5" />
              {t("security2fa.disableTotp")}
            </Button>
          </div>
        </div>

        {pendingSetup ? (
          <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-4 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold">{t("security2fa.step1Label")}</div>
              <p className="text-xs text-[var(--vk-fg-muted)]">{t("security2fa.step1Hint")}</p>

              <div className="space-y-2 pt-1">
                <div>
                  <Label>{t("security2fa.secretKeyLabel")}</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={pendingSetup.secret}
                      data-testid="totp-setup-secret"
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={t("app.copy")}
                      onClick={() =>
                        void copyText(t("security2fa.secretKeyLabel"), pendingSetup.secret)
                      }
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div>
                  <Label>{t("security2fa.otpauthUriLabel")}</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={pendingSetup.otpauthUri}
                      data-testid="totp-setup-uri"
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={t("app.copy")}
                      onClick={() =>
                        void copyText(t("security2fa.otpauthUriLabel"), pendingSetup.otpauthUri)
                      }
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            <form onSubmit={(e) => void handleVerifyTotpSetup(e)} className="space-y-3">
              <div>
                <Label htmlFor="totp-verify-code">{t("security2fa.step2Label")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="totp-verify-code"
                    required
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="123456"
                    className="max-w-xs font-mono tracking-wider"
                  />
                  <Button type="submit" loading={totpLoading}>
                    {t("security2fa.verifyAndEnable")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setPendingSetup(null);
                      setVerifyCode("");
                    }}
                  >
                    {t("app.cancel")}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        ) : null}

        {backupCodes ? (
          <div
            data-testid="backup-codes-panel"
            className="rounded-xl border border-[var(--vk-accent)]/35 bg-[var(--vk-accent-soft)]/35 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--vk-accent)]">
                <CheckCircle2 className="h-4 w-4" />
                {t("security2fa.backupCodesTitle")}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void copyText(t("security2fa.backupCodesTitle"), backupCodes.join("\n"))
                  }
                >
                  <Copy className="h-3.5 w-3.5" />
                  {t("app.copy")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    downloadTextFile("vaultkey-backup-codes.txt", backupCodes.join("\n"))
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("security2fa.downloadCodes")}
                </Button>
              </div>
            </div>
            <p className="text-xs text-[var(--vk-fg-muted)]">{t("security2fa.backupCodesHint")}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {backupCodes.map((code) => (
                <div
                  key={code}
                  className="rounded-lg border border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] px-2.5 py-1.5 text-center font-mono text-xs"
                >
                  {code}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {totpError ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2 text-xs text-[var(--vk-danger)]"
          >
            {totpError}
          </div>
        ) : null}
      </Card>

      {/* WebAuthn / Passkeys & Security Keys */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--vk-accent-soft)] text-[var(--vk-accent)]">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold">{t("security2fa.webauthnTitle")}</h3>
              <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
                {t("security2fa.webauthnDescription")}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!isOnline || credsLoading}
            onClick={() => void loadCredentials()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>

        {webauthnSupported && handlers.createWebAuthnCredential ? (
          <form onSubmit={(e) => void handleRegisterWebAuthn(e)} className="flex flex-wrap gap-2">
            <Input
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder={t("security2fa.keyNamePlaceholder")}
              className="flex-1 min-w-48"
            />
            <Button type="submit" variant="secondary" loading={registeringKey} disabled={!isOnline}>
              <Plus className="h-4 w-4" />
              {t("security2fa.addSecurityKey")}
            </Button>
          </form>
        ) : (
          <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 px-3.5 py-2.5 text-xs text-[var(--vk-fg-muted)]">
            {t("security2fa.webauthnUnsupported")}
          </div>
        )}

        {credsError ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2 text-xs text-[var(--vk-danger)]"
          >
            {credsError}
          </div>
        ) : null}

        {credsLoading ? (
          <div className="py-3 text-xs text-[var(--vk-fg-muted)]">{t("app.loading")}</div>
        ) : credentials.length === 0 ? (
          <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-4 text-center text-xs text-[var(--vk-fg-muted)]">
            {t("security2fa.noKeysRegistered")}
          </div>
        ) : (
          <div className="space-y-2">
            {credentials.map((cred) => (
              <div
                key={cred.id}
                data-testid={`webauthn-cred-${cred.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium">{cred.name}</div>
                  <div className="text-[11px] text-[var(--vk-fg-muted)]">
                    {t("security2fa.keyAddedAt", {
                      date: new Date(cred.createdAt).toLocaleDateString(),
                    })}
                    {cred.lastUsedAt
                      ? ` · ${t("security2fa.keyLastUsed", {
                          date: new Date(cred.lastUsedAt).toLocaleDateString(),
                        })}`
                      : ""}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!isOnline}
                  loading={deletingKeyId === cred.id}
                  aria-label={t("app.delete")}
                  onClick={() => void handleDeleteWebAuthn(cred.id)}
                >
                  <Trash2 className="h-4 w-4 text-[var(--vk-danger)]" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Master Password Confirmation Dialog for Regenerate / Disable */}
      <Dialog
        open={actionDialog !== null}
        onOpenChange={(open) => {
          if (!open) setActionDialog(null);
        }}
      >
        <DialogContent
          title={
            actionDialog === "regenerate"
              ? t("security2fa.regenerateBackupCodes")
              : t("security2fa.disableTotp")
          }
          description={
            actionDialog === "regenerate"
              ? t("security2fa.regenerateConfirmDesc")
              : t("security2fa.disableConfirmDesc")
          }
        >
          <form onSubmit={(e) => void handleConfirmProtectedAction(e)} className="space-y-4">
            <div>
              <Label htmlFor="s2fa-reauth-pw">{t("auth.masterPassword")}</Label>
              <Input
                id="s2fa-reauth-pw"
                type="password"
                required
                autoFocus
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
              />
            </div>

            {actionDialog === "disable" ? (
              <div>
                <Label htmlFor="s2fa-disable-code">{t("security2fa.currentTotpCode")}</Label>
                <Input
                  id="s2fa-disable-code"
                  required
                  value={disableTotpCode}
                  onChange={(e) => setDisableTotpCode(e.target.value)}
                  placeholder="123456"
                  className="font-mono tracking-wider"
                />
              </div>
            ) : null}

            {actionError ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3 py-2 text-xs text-[var(--vk-danger)]"
              >
                {actionError}
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setActionDialog(null)}>
                {t("app.cancel")}
              </Button>
              <Button
                type="submit"
                variant={actionDialog === "disable" ? "danger" : "primary"}
                loading={actionLoading}
              >
                {t("app.confirm")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
