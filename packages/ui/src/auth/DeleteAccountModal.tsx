import {
  deriveMasterAndAuthKeys,
  fromBase64Url,
  zeroize,
  type DeleteAccountRequest,
  type SyncUserKeys,
} from "@vaultkey/core";
import React, { useState } from "react";
import { Button, Dialog, DialogContent, Input, Label } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface DeleteAccountModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentKeys: SyncUserKeys;
  onDeleteAccount: (payload: DeleteAccountRequest) => Promise<void>;
}

export function DeleteAccountModal({
  open,
  onOpenChange,
  currentKeys,
  onDeleteAccount,
}: DeleteAccountModalProps) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    let derived: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;

    try {
      derived = await deriveMasterAndAuthKeys(password, fromBase64Url(currentKeys.salt), {
        algorithm: currentKeys.kdfAlgorithm,
        memoryKiB: currentKeys.kdfMemoryKiB,
        iterations: currentKeys.kdfIterations,
        parallelism: currentKeys.kdfParallelism,
      });

      await onDeleteAccount({
        authKey: derived.authKeyB64,
        ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
      });

      setPassword("");
      setTotpCode("");
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("auth.invalidPasswordOrKey"));
    } finally {
      zeroize(derived?.masterKey, derived?.authKey);
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t("auth.deleteAccountTitle")}
        description={t("auth.deleteAccountWarning")}
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor="da-password">{t("auth.masterPassword")}</Label>
            <Input
              id="da-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="da-totp">{t("auth.deleteAccountTotp")}</Label>
            <Input
              id="da-totp"
              placeholder="123456"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
            />
          </div>

          {error ? (
            <div className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3 py-2 text-xs text-[var(--vk-danger)]">
              {error}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              {t("app.cancel")}
            </Button>
            <Button type="submit" variant="danger" loading={loading}>
              {t("auth.deleteAccountConfirm")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
