import { estimatePasswordStrength } from "@vaultkey/core";
import React, { useMemo } from "react";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface StrengthMeterProps {
  password: string;
  userInputs?: string[];
  className?: string;
}

const SCORE_VARS = [
  "var(--vk-danger)",
  "var(--vk-danger)",
  "var(--vk-warning)",
  "var(--vk-success)",
  "var(--vk-success)",
];

export function StrengthMeter({ password, userInputs = [], className }: StrengthMeterProps) {
  const { t } = useTranslation();

  const result = useMemo(
    () => estimatePasswordStrength(password, userInputs),
    [password, userInputs],
  );

  const scoreLabel = t(`auth.strength.score${result.score}`);
  const activeColor = SCORE_VARS[result.score] ?? "var(--vk-success)";

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between text-xs">
        <span className="text-[var(--vk-fg-muted)]">{t("auth.strength.label")}</span>
        <span className="font-medium text-[var(--vk-fg)]">
          {password.length > 0 ? scoreLabel : "—"}
        </span>
      </div>
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[0, 1, 2, 3].map((idx) => {
          const filled = password.length > 0 && result.score > idx;
          return (
            <div
              key={idx}
              className="h-1.5 rounded-full transition-colors duration-200"
              style={{
                backgroundColor: filled ? activeColor : "var(--vk-border)",
              }}
            />
          );
        })}
      </div>
      {password.length > 0 ? (
        <div className="flex flex-col gap-0.5 text-[11px] text-[var(--vk-fg-muted)]">
          <span>{t("auth.strength.crackTime", { time: result.crackTimeOfflineSlow })}</span>
          {result.warning ? (
            <span className="text-[var(--vk-warning)]">{result.warning}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
