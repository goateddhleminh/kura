import type { VaultItem } from "@vaultkey/core";
import { AlertTriangle, Check, Trash2 } from "lucide-react";
import React from "react";
import { Button } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface ConflictBannerProps {
  conflictItem: VaultItem;
  originalItem?: VaultItem;
  onKeepBoth: (conflictItem: VaultItem) => Promise<void> | void;
  onDiscardCopy: (conflictItem: VaultItem) => Promise<void> | void;
}

export function ConflictBanner({
  conflictItem,
  originalItem,
  onKeepBoth,
  onDiscardCopy,
}: ConflictBannerProps) {
  const { t } = useTranslation();

  return (
    <div
      data-testid="conflict-banner"
      className="mb-5 rounded-xl border border-[var(--vk-warning)]/35 bg-[var(--vk-warning-soft)] p-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--vk-warning)]" />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--vk-fg)]">
              {t("vault.conflictBannerTitle")}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
              {t("vault.conflictBannerDescription")}
            </p>
          </div>

          {originalItem ? (
            <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-elevated)]/80 p-3 text-xs space-y-1">
              <div className="font-medium text-[var(--vk-fg)]">Original: {originalItem.name}</div>
              <div className="text-[var(--vk-fg-muted)]">
                Updated: {new Date(originalItem.updatedAt).toLocaleString()}
              </div>
              {originalItem.type === "login" && conflictItem.type === "login" ? (
                <div className="text-[var(--vk-fg-muted)]">
                  Original username: {originalItem.username || "—"} | Copy username:{" "}
                  {conflictItem.username || "—"}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-[var(--vk-fg-muted)]">
              {t("vault.conflictOriginalMissing")}
            </p>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void onKeepBoth(conflictItem)}
            >
              <Check className="h-3.5 w-3.5 text-[var(--vk-accent)]" />
              {t("vault.keepBoth")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => void onDiscardCopy(conflictItem)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("vault.resolveDeleteCopy")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
