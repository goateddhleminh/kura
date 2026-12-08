import {
  DEFAULT_KDF_PARAMS,
  aadVault,
  deriveMasterAndAuthKeys,
  encryptJsonWireRecord,
  generateRecoveryKey,
  generateSalt,
  generateUserKeypair,
  generateVaultKey,
  toBase64Url,
  wrapPrivateKey,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
  type RegisterRequest,
} from "@vaultkey/core";
import { motion } from "framer-motion";
import { Eye, EyeOff } from "lucide-react";
import React, { useState } from "react";
import {
  Button,
  EASE_OUT_EXPO,
  Input,
  Label,
  SpecularCard,
  VaultTumblerEmblem,
} from "../components/index.js";
import { EmergencyKitCard } from "../emergency-kit/EmergencyKitCard.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import { StrengthMeter } from "./StrengthMeter.js";

export interface SignupSubmitContext {
  registerRequest: RegisterRequest;
  vaultKey: Uint8Array;
  personalVaultName: string;
}

export interface SignupFormProps {
  onRegister: (ctx: SignupSubmitContext) => Promise<{ email: string }>;
  onComplete: () => void;
  onSwitchToLogin: () => void;
  onCopySecret?: (label: string, value: string) => Promise<void> | void;
  deviceName?: string;
  deviceType?: "web" | "desktop";
  platformName?: string;
}

export function SignupForm({
  onRegister,
  onComplete,
  onSwitchToLogin,
  onCopySecret,
  deviceName = "Web Browser",
  deviceType = "web",
  platformName = "web",
}: SignupFormProps) {
  const { locale, t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCount, setErrorCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const [recoveryStep, setRecoveryStep] = useState<{
    email: string;
    recoveryKey: string;
    createdAt: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      setError(t("auth.email"));
      return;
    }
    if (password.length < 10) {
      setError(t("auth.passwordTooShort"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("auth.passwordMismatch"));
      return;
    }

    setSubmitting(true);
    let derived: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;
    let keypair: Awaited<ReturnType<typeof generateUserKeypair>> | null = null;
    let recovery: ReturnType<typeof generateRecoveryKey> | null = null;
    let vaultKey: Uint8Array | null = null;

    try {
      const salt = generateSalt();
      const kdfParams = DEFAULT_KDF_PARAMS;
      derived = await deriveMasterAndAuthKeys(password, salt, kdfParams);
      vaultKey = generateVaultKey();
      keypair = await generateUserKeypair();
      recovery = generateRecoveryKey();

      const [wrappedVaultKey, wrappedVaultKeyByRecovery, wrappedPrivateKey] = await Promise.all([
        wrapVaultKey(vaultKey, derived.masterKey),
        wrapVaultKeyWithRecovery(vaultKey, recovery.bytes),
        wrapPrivateKey(keypair.privateKey, vaultKey),
      ]);

      const personalVaultId = globalThis.crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const personalVaultName = locale === "vi" ? "Két cá nhân" : "Personal Vault";
      const encryptedVaultName = await encryptJsonWireRecord(
        {
          id: personalVaultId,
          type: "personal",
          name: personalVaultName,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        vaultKey,
        aadVault(personalVaultId),
      );

      const registerRequest: RegisterRequest = {
        email: trimmedEmail,
        locale,
        authKey: derived.authKeyB64,
        kdfParams,
        salt: toBase64Url(salt),
        wrappedVaultKey: JSON.stringify(wrappedVaultKey),
        wrappedVaultKeyByRecovery: JSON.stringify(wrappedVaultKeyByRecovery),
        publicKey: keypair.publicKeyB64,
        wrappedPrivateKey: JSON.stringify(wrappedPrivateKey),
        personalVault: {
          id: personalVaultId,
          encryptedName: encryptedVaultName.encryptedBlob,
          nonce: encryptedVaultName.nonce,
        },
        device: {
          deviceName,
          deviceType,
          platform: platformName,
        },
      };

      const registered = await onRegister({
        registerRequest,
        vaultKey,
        personalVaultName,
      });

      const formattedRecovery = recovery.formatted;
      setPassword("");
      setConfirmPassword("");
      setRecoveryStep({
        email: registered.email,
        recoveryKey: formattedRecovery,
        createdAt: nowIso,
      });
    } catch (err) {
      zeroize(vaultKey);
      setErrorCount((c) => c + 1);
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      zeroize(derived?.masterKey, derived?.authKey, keypair?.privateKey, recovery?.bytes);
      setSubmitting(false);
    }
  };

  if (recoveryStep) {
    return (
      <EmergencyKitCard
        email={recoveryStep.email}
        recoveryKey={recoveryStep.recoveryKey}
        createdAt={recoveryStep.createdAt}
        onComplete={onComplete}
        onCopySecret={onCopySecret}
      />
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
      className="w-full max-w-md"
    >
      <SpecularCard className="w-full p-7 sm:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <VaultTumblerEmblem
            activityStep={password.length}
            spinning={submitting}
            errorCount={errorCount}
            size={44}
          />
          <h1 className="mt-3.5 text-[22px] font-semibold tracking-tight text-[var(--vk-fg)]">
            {t("auth.signUpTitle")}
          </h1>
          <p className="mt-1 text-xs text-[var(--vk-fg-subtle)]">{t("auth.signUpSubtitle")}</p>
        </div>

        <div
          role="tablist"
          aria-label="Authentication mode"
          className="mb-5 grid grid-cols-2 gap-1 rounded-[9px] bg-[var(--vk-bg-subtle)] p-[3px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={false}
            onClick={onSwitchToLogin}
            className="rounded-[7px] py-1.5 text-[13px] font-medium text-[var(--vk-fg-muted)] transition-colors hover:text-[var(--vk-fg)] cursor-pointer"
          >
            {t("auth.signIn")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="rounded-[7px] bg-[var(--vk-bg-elevated)] py-1.5 text-[13px] font-semibold text-[var(--vk-fg)] shadow-[var(--vk-shadow-sm)] cursor-default"
          >
            {t("auth.createAccount")}
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor="signup-email">{t("auth.email")}</Label>
            <Input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              placeholder={t("auth.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="signup-password">{t("auth.masterPassword")}</Label>
            <div className="relative">
              <Input
                id="signup-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                placeholder={t("auth.masterPasswordPlaceholder")}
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
            <StrengthMeter password={password} userInputs={[email]} className="mt-2.5" />
          </div>

          <div>
            <Label htmlFor="signup-confirm-password">{t("auth.confirmMasterPassword")}</Label>
            <Input
              id="signup-confirm-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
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

          <Button type="submit" loading={submitting} className="w-full" size="lg">
            {submitting ? t("auth.creatingAccount") : t("auth.createAccount")}
          </Button>
        </form>

        <div className="mt-5 border-t border-[var(--vk-border)] pt-4 text-center">
          <button
            type="button"
            onClick={onSwitchToLogin}
            className="text-xs font-medium text-[var(--vk-accent)] hover:underline cursor-pointer"
          >
            {t("auth.switchToSignIn")}
          </button>
        </div>
      </SpecularCard>
    </motion.div>
  );
}
