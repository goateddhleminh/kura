import {
  EncryptedEnvelopeSchema,
  deriveMasterAndAuthKeys,
  fromBase64Url,
  unwrapVaultKey,
  zeroize,
  type AuthSuccessResponse,
  type LoginResponse,
  type MfaMethod,
  type PreloginResponse,
} from "@vaultkey/core";
import { motion } from "framer-motion";
import { Eye, EyeOff } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  EASE_OUT_EXPO,
  Input,
  Label,
  SpecularCard,
  Tabs,
  TabsList,
  TabsTrigger,
  VaultTumblerEmblem,
} from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface LoginHandlers {
  prelogin: (email: string) => Promise<PreloginResponse>;
  login: (payload: {
    email: string;
    authKey: string;
    device: { deviceName: string; deviceType: "web" | "desktop"; platform: string };
  }) => Promise<LoginResponse>;
  verifyMfa: (payload: {
    mfaToken: string;
    method: MfaMethod;
    code?: string;
    webauthnResponse?: unknown;
  }) => Promise<AuthSuccessResponse>;
  getWebAuthnLoginOptions?: (mfaToken: string) => Promise<{
    challengeId: string | null;
    options: Record<string, unknown>;
  }>;
  performWebAuthnAssertion?: (options: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onAuthenticated: (auth: AuthSuccessResponse, vaultKey: Uint8Array) => Promise<void> | void;
}

export interface LoginFormProps {
  handlers: LoginHandlers;
  onSwitchToSignup: () => void;
  deviceName?: string;
  deviceType?: "web" | "desktop";
  platformName?: string;
}

export function LoginForm({
  handlers,
  onSwitchToSignup,
  deviceName = "Web Browser",
  deviceType = "web",
  platformName = "web",
}: LoginFormProps) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCount, setErrorCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const [mfaChallenge, setMfaChallenge] = useState<{
    mfaToken: string;
    methods: MfaMethod[];
    masterKey: Uint8Array;
  } | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<MfaMethod>("totp");
  const [mfaCode, setMfaCode] = useState("");
  const mfaMasterKeyRef = useRef<Uint8Array | null>(null);

  useEffect(() => {
    return () => {
      zeroize(mfaMasterKeyRef.current);
      mfaMasterKeyRef.current = null;
    };
  }, []);

  const completeWithMasterKey = async (auth: AuthSuccessResponse, masterKey: Uint8Array) => {
    const wrapped = EncryptedEnvelopeSchema.parse(JSON.parse(auth.keys.wrappedVaultKey));
    const vaultKey = await unwrapVaultKey(wrapped, masterKey);
    zeroize(masterKey);
    if (mfaMasterKeyRef.current === masterKey) {
      mfaMasterKeyRef.current = null;
    }
    await handlers.onAuthenticated(auth, vaultKey);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    let derived: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;
    let handedOffMasterKey = false;

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const prelogin = await handlers.prelogin(normalizedEmail);
      const saltBytes = fromBase64Url(prelogin.salt);

      derived = await deriveMasterAndAuthKeys(password, saltBytes, {
        algorithm: prelogin.kdfAlgorithm,
        memoryKiB: prelogin.kdfMemoryKiB,
        iterations: prelogin.kdfIterations,
        parallelism: prelogin.kdfParallelism,
      });

      const response = await handlers.login({
        email: normalizedEmail,
        authKey: derived.authKeyB64,
        device: {
          deviceName,
          deviceType,
          platform: platformName,
        },
      });

      if (response.status === "mfa_required") {
        handedOffMasterKey = true;
        mfaMasterKeyRef.current = derived.masterKey;
        setSelectedMethod(response.methods[0] ?? "totp");
        setMfaChallenge({
          mfaToken: response.mfaToken,
          methods: response.methods,
          masterKey: derived.masterKey,
        });
        setPassword("");
      } else {
        await completeWithMasterKey(response, derived.masterKey);
        setPassword("");
      }
    } catch (err) {
      setErrorCount((c) => c + 1);
      setError(err instanceof Error ? err.message : t("auth.invalidPasswordOrKey"));
    } finally {
      zeroize(derived?.authKey);
      if (!handedOffMasterKey) {
        zeroize(derived?.masterKey);
      }
      setLoading(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError(null);
    setLoading(true);

    try {
      let auth: AuthSuccessResponse;
      if (selectedMethod === "webauthn") {
        if (!handlers.getWebAuthnLoginOptions || !handlers.performWebAuthnAssertion) {
          throw new Error("WebAuthn is not available on this platform.");
        }
        const { challengeId, options } = await handlers.getWebAuthnLoginOptions(
          mfaChallenge.mfaToken,
        );
        const assertion = await handlers.performWebAuthnAssertion(options);
        auth = await handlers.verifyMfa({
          mfaToken: mfaChallenge.mfaToken,
          method: "webauthn",
          webauthnResponse: { challengeId, response: assertion },
        });
      } else {
        auth = await handlers.verifyMfa({
          mfaToken: mfaChallenge.mfaToken,
          method: selectedMethod,
          code: mfaCode.trim(),
        });
      }

      await completeWithMasterKey(auth, mfaChallenge.masterKey);
      setMfaChallenge(null);
      setMfaCode("");
    } catch (err) {
      setErrorCount((c) => c + 1);
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setLoading(false);
    }
  };

  if (mfaChallenge) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
        className="w-full max-w-md"
      >
        <SpecularCard className="w-full p-6 sm:p-8">
          <div className="mb-5 flex items-center gap-3.5">
            <VaultTumblerEmblem
              activityStep={mfaCode.length}
              spinning={loading}
              errorCount={errorCount}
              size={42}
            />
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{t("auth.mfaTitle")}</h1>
              <p className="text-xs text-[var(--vk-fg-muted)]">{t("auth.mfaSubtitle")}</p>
            </div>
          </div>

          <Tabs
            value={selectedMethod}
            onValueChange={(v) => setSelectedMethod(v as MfaMethod)}
            className="mb-4"
          >
            <TabsList className="w-full">
              {mfaChallenge.methods.map((method) => (
                <TabsTrigger key={method} value={method} className="flex-1">
                  {method === "totp"
                    ? t("auth.mfaTotpCode")
                    : method === "backup_code"
                      ? t("auth.mfaBackupCode")
                      : t("auth.mfaWebAuthn")}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <form onSubmit={(e) => void handleMfaSubmit(e)} className="space-y-4">
            {selectedMethod !== "webauthn" ? (
              <div>
                <Label htmlFor="mfa-code-input">
                  {selectedMethod === "totp" ? t("auth.mfaTotpCode") : t("auth.mfaBackupCode")}
                </Label>
                <Input
                  id="mfa-code-input"
                  autoFocus
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder={selectedMethod === "totp" ? "123456" : "XXXX-XXXX"}
                  className="font-mono tracking-wider"
                />
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]"
              >
                {error}
              </div>
            ) : null}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  zeroize(mfaChallenge.masterKey);
                  mfaMasterKeyRef.current = null;
                  setMfaChallenge(null);
                  setError(null);
                }}
              >
                {t("app.back")}
              </Button>
              <Button type="submit" loading={loading} className="flex-1">
                {selectedMethod === "webauthn" ? t("auth.mfaUseWebAuthn") : t("auth.mfaVerify")}
              </Button>
            </div>
          </form>
        </SpecularCard>
      </motion.div>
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
            spinning={loading}
            errorCount={errorCount}
            size={44}
          />
          <h1 className="mt-3.5 text-[22px] font-semibold tracking-tight text-[var(--vk-fg)]">
            {t("auth.signInTitle")}
          </h1>
          <p className="mt-1 text-xs text-[var(--vk-fg-subtle)]">{t("auth.signInSubtitle")}</p>
        </div>

        <div
          role="tablist"
          aria-label="Authentication mode"
          className="mb-5 grid grid-cols-2 gap-1 rounded-[9px] bg-[var(--vk-bg-subtle)] p-[3px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="rounded-[7px] bg-[var(--vk-bg-elevated)] py-1.5 text-[13px] font-semibold text-[var(--vk-fg)] shadow-[var(--vk-shadow-sm)] cursor-default"
          >
            {t("auth.signIn")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            onClick={onSwitchToSignup}
            className="rounded-[7px] py-1.5 text-[13px] font-medium text-[var(--vk-fg-muted)] transition-colors hover:text-[var(--vk-fg)] cursor-pointer"
          >
            {t("auth.createAccount")}
          </button>
        </div>

        <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor="login-email">{t("auth.email")}</Label>
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              placeholder={t("auth.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="login-password">{t("auth.masterPassword")}</Label>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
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
            {loading ? t("auth.signingIn") : t("auth.signIn")}
          </Button>
        </form>

        <div className="mt-5 border-t border-[var(--vk-border)] pt-4 text-center">
          <button
            type="button"
            onClick={onSwitchToSignup}
            className="text-xs font-medium text-[var(--vk-accent)] hover:underline cursor-pointer"
          >
            {t("auth.switchToSignUp")}
          </button>
        </div>
      </SpecularCard>
    </motion.div>
  );
}
