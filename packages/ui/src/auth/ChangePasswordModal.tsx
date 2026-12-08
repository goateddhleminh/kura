import {
  EncryptedEnvelopeSchema,
  fromBase64Url,
  rewrapVaultKeyForPasswordChange,
  type ChangePasswordRequest,
  type SyncUserKeys,
} from "@vaultkey/core";
import React, { useState } from "react";
import { Button, Dialog, DialogContent, Input, Label } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import { StrengthMeter } from "./StrengthMeter.js";

export interface ChangePasswordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email: string;
  currentKeys: SyncUserKeys;
  onSubmitChange: (payload: ChangePasswordRequest) => Promise<{ keyVersion: number }>;
}

export function ChangePasswordModal({
  open,
  onOpenChange,
  email,
  currentKeys,
  onSubmitChange,
}: ChangePasswordModalProps) {
  const { t } = useTranslation();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (newPassword.length < 10) {
      setError(t("auth.passwordTooShort"));
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError(t("auth.passwordMismatch"));
      return;
    }

    setLoading(true);
    try {
      const currentWrapped = EncryptedEnvelopeSchema.parse(JSON.parse(currentKeys.wrappedVaultKey));
      const result = await rewrapVaultKeyForPasswordChange({
        currentMasterPassword: currentPassword,
        currentSalt: fromBase64Url(currentKeys.salt),
        currentKdfParams: {
          algorithm: currentKeys.kdfAlgorithm,
          memoryKiB: currentKeys.kdfMemoryKiB,
          iterations: currentKeys.kdfIterations,
          parallelism: currentKeys.kdfParallelism,
        },
        currentWrappedVaultKey: currentWrapped,
        newMasterPassword: newPassword,
      });

      await onSubmitChange({
        oldAuthKey: result.oldAuthKeyB64,
        newAuthKey: result.newAuthKeyB64,
        newKdfParams: result.newKdfParams,
        newSalt: result.newSaltB64,
        newWrappedVaultKey: JSON.stringify(result.newWrappedVaultKey),
      });

      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("auth.invalidPasswordOrKey"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t("auth.changePasswordTitle")}
        description={t("auth.changePasswordDescription")}
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor="cp-current">{t("auth.currentPassword")}</Label>
            <Input
              id="cp-current"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="cp-new">{t("auth.newPassword")}</Label>
            <Input
              id="cp-new"
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <StrengthMeter password={newPassword} userInputs={[email]} className="mt-2" />
          </div>

          <div>
            <Label htmlFor="cp-confirm">{t("auth.confirmNewPassword")}</Label>
            <Input
              id="cp-confirm"
              type="password"
              required
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
            />
          </div>

          {error ? (
            <div className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3 py-2 text-xs text-[var(--vk-danger)]">
              {error}
            </div>
          ) : null}

          {success ? (
            <div className="rounded-xl border border-[var(--vk-accent)]/30 bg-[var(--vk-accent-soft)] px-3 py-2 text-xs text-[var(--vk-accent)]">
              {t("auth.passwordChangedSuccess")}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              {t("app.close")}
            </Button>
            <Button type="submit" loading={loading}>
              {t("auth.changePasswordAction")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
