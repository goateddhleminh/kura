import { Check, Copy, Download, ShieldAlert } from "lucide-react";
import React, { useState } from "react";
import { Button, Card } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import { downloadEmergencyKitPdf } from "./pdf.js";

export interface EmergencyKitCardProps {
  email: string;
  recoveryKey: string;
  createdAt?: string;
  onComplete?: () => void;
  onCopySecret?: (label: string, value: string) => Promise<void> | void;
  requireAcknowledgement?: boolean;
}

export function EmergencyKitCard({
  email,
  recoveryKey,
  createdAt,
  onComplete,
  onCopySecret,
  requireAcknowledgement = true,
}: EmergencyKitCardProps) {
  const { locale, t } = useTranslation();
  const [downloaded, setDownloaded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const handleDownload = () => {
    downloadEmergencyKitPdf({
      email,
      recoveryKey,
      createdAt,
      locale,
    });
    setDownloaded(true);
  };

  const handleCopy = async () => {
    if (onCopySecret) {
      await onCopySecret(t("emergencyKit.recoveryKeyLabel"), recoveryKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Card className="w-full max-w-lg p-6 sm:p-8">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--vk-accent-soft)] text-[var(--vk-accent)]">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t("emergencyKit.title")}</h2>
          <p className="text-xs text-[var(--vk-fg-muted)]">{email}</p>
        </div>
      </div>

      <p className="mb-5 text-sm leading-relaxed text-[var(--vk-fg-muted)]">
        {t("emergencyKit.subtitle")}
      </p>

      <div className="mb-5 rounded-lg border border-[var(--vk-selected-border)] bg-[var(--vk-accent-soft)] p-4">
        <div className="mb-1.5 text-xs font-semibold text-[var(--vk-accent-soft-fg)]">
          {t("emergencyKit.recoveryKeyLabel")}
        </div>
        <div
          data-testid="recovery-key-display"
          className="vk-mono select-all break-all text-sm font-semibold tracking-wide text-[var(--vk-fg)]"
        >
          {recoveryKey}
        </div>
      </div>

      <div className="mb-6 flex flex-wrap gap-2.5">
        <Button type="button" onClick={handleDownload} className="flex-1">
          <Download className="h-4 w-4" />
          {t("emergencyKit.downloadPdf")}
        </Button>
        <Button type="button" variant="secondary" onClick={() => void handleCopy()}>
          {copied ? (
            <Check className="h-4 w-4 text-[var(--vk-accent)]" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          {copied ? t("app.copied") : t("emergencyKit.copyRecoveryKey")}
        </Button>
      </div>

      {onComplete ? (
        <div className="space-y-4 border-t border-[var(--vk-border)] pt-4">
          {requireAcknowledgement ? (
            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[var(--vk-fg-muted)]">
              <input
                type="checkbox"
                checked={acknowledged || downloaded}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--vk-accent)]"
              />
              <span>{t("emergencyKit.acknowledgeCheckbox")}</span>
            </label>
          ) : null}
          <Button
            type="button"
            className="w-full"
            disabled={requireAcknowledgement && !(acknowledged || downloaded)}
            onClick={onComplete}
          >
            {t("emergencyKit.finishSetup")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
