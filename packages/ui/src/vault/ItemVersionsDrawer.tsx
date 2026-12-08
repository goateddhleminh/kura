import type { VaultItem } from "@vaultkey/core";
import { Eye, EyeOff, History, RotateCcw } from "lucide-react";
import React, { useEffect, useState } from "react";
import { Badge, Button, Card, Dialog, DialogContent, useToast } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import { getPrimarySecret, type DecryptedItemEntry } from "./types.js";

export interface DecryptedItemVersion {
  id: string;
  revision: number;
  createdAt: string;
  item: VaultItem;
}

export interface ItemVersionsDrawerProps {
  entry: DecryptedItemEntry;
  isOnline: boolean;
  onLoadVersions: (entry: DecryptedItemEntry) => Promise<DecryptedItemVersion[]>;
  onRestoreVersion: (restoredItem: VaultItem) => Promise<void>;
}

function summarizeVersion(item: VaultItem): string {
  switch (item.type) {
    case "login":
      return item.username || item.urls[0] || item.name;
    case "card":
      return item.cardNumber
        ? `•••• ${item.cardNumber.slice(-4)}`
        : item.cardholderName || item.name;
    case "note":
      return item.content.slice(0, 80);
    case "identity":
      return item.fullName || item.email || item.name;
    case "wifi":
      return item.ssid || item.name;
    case "license":
      return item.softwareName || item.licensedTo || item.name;
  }
}

export function ItemVersionsDrawer({
  entry,
  isOnline,
  onLoadVersions,
  onRestoreVersion,
}: ItemVersionsDrawerProps) {
  const { t } = useTranslation();
  const { notify } = useToast();

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [versions, setVersions] = useState<DecryptedItemVersion[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setOpen(false);
    setVersions([]);
    setError(null);
    setRevealedIds({});
  }, [entry.item.id]);

  const loadHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await onLoadVersions(entry);
      setVersions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setLoading(false);
    }
  };

  const handleOpen = () => {
    setOpen(true);
    void loadHistory();
  };

  const handleRestore = async (ver: DecryptedItemVersion) => {
    setRestoringId(ver.id);
    setError(null);
    try {
      const nowIso = new Date().toISOString();
      const restored: VaultItem = {
        ...ver.item,
        id: entry.item.id,
        vaultId: entry.item.vaultId,
        createdAt: entry.item.createdAt,
        updatedAt: nowIso,
        ...(ver.item.type === "login" &&
        entry.item.type === "login" &&
        ver.item.password !== entry.item.password
          ? { passwordUpdatedAt: nowIso }
          : {}),
      };
      await onRestoreVersion(restored);
      notify(t("versions.restoredSuccess", { revision: ver.revision }), "success");
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <>
      <Card className="flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="flex items-center gap-2.5">
          <History className="h-4 w-4 text-[var(--vk-fg-muted)]" />
          <div>
            <div className="text-xs font-semibold">{t("v2.versionHistory")}</div>
            <div className="text-[11px] text-[var(--vk-fg-muted)]">
              {t("versions.currentRevision", { revision: entry.revision })}
            </div>
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!isOnline}
          onClick={handleOpen}
        >
          <History className="h-3.5 w-3.5" />
          {t("versions.viewHistory")}
        </Button>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={t("versions.drawerTitle", { name: entry.item.name })}
          description={t("versions.drawerSubtitle")}
          className="max-w-xl"
        >
          <div className="space-y-3">
            {loading ? (
              <div className="py-6 text-center text-xs text-[var(--vk-fg-muted)]">
                {t("versions.loading")}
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

            {!loading && !error && versions.length === 0 ? (
              <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-5 text-center text-xs text-[var(--vk-fg-muted)]">
                {t("versions.empty")}
              </div>
            ) : null}

            {!loading && versions.length > 0 ? (
              <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
                {versions.map((ver) => {
                  const primarySecret = getPrimarySecret(ver.item);
                  const revealed = Boolean(revealedIds[ver.id]);
                  const summary = summarizeVersion(ver.item);
                  return (
                    <div
                      key={ver.id}
                      data-testid={`version-row-${ver.revision}`}
                      className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge variant="accent">
                            {t("versions.revisionBadge", { revision: ver.revision })}
                          </Badge>
                          <span className="text-xs font-medium text-[var(--vk-fg)]">
                            {ver.item.name}
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--vk-fg-muted)]">
                          {new Date(ver.createdAt).toLocaleString()}
                        </span>
                      </div>

                      {summary ? (
                        <div className="text-xs text-[var(--vk-fg-muted)] truncate">{summary}</div>
                      ) : null}

                      {primarySecret ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] px-2.5 py-1.5">
                          <div className="min-w-0 flex-1">
                            <span className="text-[11px] font-medium text-[var(--vk-fg-subtle)]">
                              {primarySecret.field}:{" "}
                            </span>
                            <span className="font-mono text-xs text-[var(--vk-fg)] break-all">
                              {revealed
                                ? primarySecret.value
                                : "•".repeat(Math.min(14, Math.max(8, primarySecret.value.length)))}
                            </span>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={revealed ? t("app.hide") : t("app.reveal")}
                            onClick={() =>
                              setRevealedIds((prev) => ({
                                ...prev,
                                [ver.id]: !prev[ver.id],
                              }))
                            }
                          >
                            {revealed ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      ) : null}

                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={Boolean(entry.deletedAt)}
                          loading={restoringId === ver.id}
                          onClick={() => void handleRestore(ver)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t("versions.restore")}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="flex justify-end pt-1">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                {t("app.close")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
