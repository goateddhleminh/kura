import {
  EncryptedEnvelopeSchema,
  RecoveryWrappedEnvelopeSchema,
  deriveMasterAndAuthKeys,
  fromBase64Url,
  unwrapVaultKey,
  unwrapVaultKeyWithRecovery,
  zeroize,
  type SyncUserKeys,
} from "@vaultkey/core";
import { motion } from "framer-motion";
import { Eye, EyeOff, Fingerprint, KeyRound, LogOut } from "lucide-react";
import React, { useState } from "react";
import {
  Button,
  EASE_OUT_EXPO,
  Input,
  Label,
  SpecularCard,
  VaultTumblerEmblem,
} from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface UnlockScreenProps {
  email: string;
  keys: SyncUserKeys;
  biometricsAvailable?: boolean;
  onUnlock: (vaultKey: Uint8Array) => Promise<void> | void;
  onBiometricUnlock?: () => Promise<Uint8Array | null>;
  onSignOut: () => Promise<void> | void;
}

export function UnlockScreen({
  email,
  keys,
  biometricsAvailable = false,
  onUnlock,
  onBiometricUnlock,
  onSignOut,
}: UnlockScreenProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"password" | "recovery">("password");
  const [password, setPassword] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCount, setErrorCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const handlePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    let derived: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;
    try {
      const salt = fromBase64Url(keys.salt);
      derived = await deriveMasterAndAuthKeys(password, salt, {
        algorithm: keys.kdfAlgorithm,
        memoryKiB: keys.kdfMemoryKiB,
        iterations: keys.kdfIterations,
        parallelism: keys.kdfParallelism,
      });
      const wrapped = EncryptedEnvelopeSchema.parse(JSON.parse(keys.wrappedVaultKey));
      const vaultKey = await unwrapVaultKey(wrapped, derived.masterKey);
      setPassword("");
      await onUnlock(vaultKey);
    } catch {
      setErrorCount((c) => c + 1);
      setError(t("auth.invalidPasswordOrKey"));
    } finally {
      zeroize(derived?.masterKey, derived?.authKey);
      setLoading(false);
    }
  };

  const handleRecoveryUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!keys.wrappedVaultKeyByRecovery) {
      setError(t("auth.invalidPasswordOrKey"));
      return;
    }
    setLoading(true);
    try {
      const wrapped = RecoveryWrappedEnvelopeSchema.parse(
        JSON.parse(keys.wrappedVaultKeyByRecovery),
      );
      const vaultKey = await unwrapVaultKeyWithRecovery(wrapped, recoveryKey);
      setRecoveryKey("");
      await onUnlock(vaultKey);
    } catch {
      setErrorCount((c) => c + 1);
      setError(t("auth.invalidPasswordOrKey"));
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricClick = async () => {
    if (!onBiometricUnlock) return;
    setError(null);
    setLoading(true);
    try {
      const vaultKey = await onBiometricUnlock();
      if (!vaultKey) {
        setError(t("auth.invalidPasswordOrKey"));
        return;
      }
      await onUnlock(vaultKey);
    } catch {
      setErrorCount((c) => c + 1);
      setError(t("auth.invalidPasswordOrKey"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
      className="w-full max-w-md"
    >
      <SpecularCard className="w-full p-6 sm:p-8">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <VaultTumblerEmblem
              activityStep={mode === "password" ? password.length : recoveryKey.length}
              spinning={loading}
              errorCount={errorCount}
              size={42}
            />
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{t("auth.lockTitle")}</h1>
              <p className="text-xs text-[var(--vk-fg-muted)]">
                {t("auth.lockedForAccount", { email })}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void onSignOut()}
            title={t("auth.signOut")}
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>

        {mode === "password" ? (
          <form onSubmit={(e) => void handlePasswordUnlock(e)} className="space-y-4">
            <p className="text-xs text-[var(--vk-fg-muted)]">{t("auth.lockSubtitle")}</p>
            <div>
              <Label htmlFor="unlock-password">{t("auth.masterPassword")}</Label>
              <div className="relative">
                <Input
                  id="unlock-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  autoFocus
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-10"
                />
                <button
                  type="button"
                  aria-label={showPassword ? t("app.hide") : t("app.reveal")}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--vk-fg-muted)] hover:text-[var(--vk-fg)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]"
              >
                {error}
              </div>
            ) : null}

            <Button type="submit" loading={loading} className="w-full" size="lg">
              {loading ? t("auth.unlocking") : t("auth.unlock")}
            </Button>

            {biometricsAvailable && onBiometricUnlock ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                disabled={loading}
                onClick={() => void handleBiometricClick()}
              >
                <Fingerprint className="h-4 w-4 text-[var(--vk-accent)]" />
                {t("auth.unlockWithBiometrics")}
              </Button>
            ) : null}
          </form>
        ) : (
          <form onSubmit={(e) => void handleRecoveryUnlock(e)} className="space-y-4">
            <p className="text-xs text-[var(--vk-fg-muted)]">{t("auth.recoveryKeyHint")}</p>
            <div>
              <Label htmlFor="unlock-recovery">{t("auth.recoveryKeyLabel")}</Label>
              <Input
                id="unlock-recovery"
                autoFocus
                required
                placeholder={t("auth.recoveryKeyPlaceholder")}
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                className="vk-mono uppercase"
              />
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]"
              >
                {error}
              </div>
            ) : null}

            <Button type="submit" loading={loading} className="w-full" size="lg">
              {loading ? t("auth.unlocking") : t("auth.unlock")}
            </Button>
          </form>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[var(--vk-border)] pt-4">
          {keys.wrappedVaultKeyByRecovery ? (
            <button
              type="button"
              onClick={() => {
                setMode((m) => (m === "password" ? "recovery" : "password"));
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--vk-accent)] hover:underline cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {mode === "password" ? t("auth.unlockWithRecovery") : t("auth.unlockWithPassword")}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="text-xs text-[var(--vk-fg-muted)] hover:text-[var(--vk-fg)] hover:underline cursor-pointer"
          >
            {t("auth.signOut")}
          </button>
        </div>
      </SpecularCard>
    </motion.div>
  );
}
