import { generateTotp, parseOtpAuthUri, type TotpCodeResult } from "@vaultkey/core";
import { AlertCircle, Copy } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { Badge, Button } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface TotpDisplayProps {
  totp: string;
  onCopySecret: (label: string, value: string) => Promise<void> | void;
}

function formatTotpDigits(code: string): string {
  if (code.length === 6) {
    return `${code.slice(0, 3)} ${code.slice(3)}`;
  }
  if (code.length === 8) {
    return `${code.slice(0, 4)} ${code.slice(4)}`;
  }
  return code;
}

export function TotpDisplay({ totp, onCopySecret }: TotpDisplayProps) {
  const { t } = useTranslation();
  const [result, setResult] = useState<TotpCodeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedMeta = useMemo(() => {
    const trimmed = totp.trim();
    if (!trimmed.toLowerCase().startsWith("otpauth://")) {
      return null;
    }
    try {
      const cfg = parseOtpAuthUri(trimmed);
      return {
        issuer: cfg.issuer,
        accountName: cfg.accountName,
      };
    } catch {
      return null;
    }
  }, [totp]);

  useEffect(() => {
    let active = true;

    const refresh = async () => {
      try {
        const next = await generateTotp(totp);
        if (active) {
          setResult(next);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setResult(null);
          setError(err instanceof Error ? err.message : t("totp.invalidSecret"));
        }
      }
    };

    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 1000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [totp, t]);

  if (error) {
    return (
      <div
        data-testid="totp-display-error"
        className="flex items-center gap-2.5 border-b border-[var(--vk-border)] py-3.5 text-xs text-[var(--vk-danger)]"
      >
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{t("totp.invalidSecret")}</span>
      </div>
    );
  }

  const remaining = result?.remainingSeconds ?? 30;
  const period = result?.period ?? 30;
  const ratio = Math.max(0, Math.min(1, remaining / period));
  const isExpiring = remaining <= 5;
  const rawCode = result?.code ?? "------";

  const radius = 11;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);

  return (
    <div
      data-testid="totp-display"
      className="grid grid-cols-1 items-start gap-2 border-b border-[var(--vk-border)] py-3.5 sm:grid-cols-[124px_1fr_auto] sm:items-center sm:gap-3.5"
    >
      <div>
        <div className="text-xs font-medium text-[var(--vk-fg-subtle)]">{t("v2.totpCode")}</div>
        {parsedMeta?.issuer ? (
          <div className="mt-0.5 truncate text-[11px] text-[var(--vk-fg-muted)]">
            {parsedMeta.issuer}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-3.5">
        <div
          data-testid="totp-code"
          className="vk-mono text-xl font-semibold tracking-[0.16em] text-[var(--vk-fg)]"
        >
          {result ? formatTotpDigits(rawCode) : "••• •••"}
        </div>

        <div
          role="progressbar"
          aria-valuenow={remaining}
          aria-valuemin={0}
          aria-valuemax={period}
          aria-label={t("v2.totpCode")}
          className="inline-flex items-center gap-1.5"
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            className="-rotate-90 shrink-0"
            aria-hidden="true"
          >
            <circle
              cx="14"
              cy="14"
              r={radius}
              fill="none"
              stroke="var(--vk-border)"
              strokeWidth="2.5"
            />
            <circle
              cx="14"
              cy="14"
              r={radius}
              fill="none"
              stroke={isExpiring ? "var(--vk-warning)" : "var(--vk-accent)"}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: "stroke-dashoffset 250ms linear" }}
            />
          </svg>
          <Badge
            variant={isExpiring ? "warning" : "default"}
            data-testid="totp-remaining"
            className="vk-tabular"
          >
            {t("totp.secondsRemaining", { seconds: remaining })}
          </Badge>
        </div>
      </div>

      <div className="flex shrink-0 items-center">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={!result}
          aria-label={t("totp.copyCode")}
          title={t("totp.copyCode")}
          onClick={() => {
            if (result) {
              void onCopySecret(t("v2.totpCode"), result.code);
            }
          }}
        >
          <Copy className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
