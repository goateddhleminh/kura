import type { SessionDto } from "@vaultkey/core";
import { Globe, LogOut, Monitor, RefreshCw, ShieldAlert } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, useToast } from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export interface SessionsPanelProps {
  isOnline: boolean;
  onListSessions: () => Promise<{ sessions: SessionDto[] }>;
  onRevokeSession: (sessionId: string) => Promise<{ ok: true }>;
  onRevokeOtherSessions: () => Promise<{ ok: true; revokedCount: number }>;
}

export function SessionsPanel({
  isOnline,
  onListSessions,
  onRevokeSession,
  onRevokeOtherSessions,
}: SessionsPanelProps) {
  const { t } = useTranslation();
  const { notify } = useToast();

  const [sessions, setSessions] = useState<SessionDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    if (!isOnline) return;
    setLoading(true);
    setError(null);
    try {
      const res = await onListSessions();
      setSessions(res.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setLoading(false);
    }
  }, [isOnline, onListSessions, t]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRevokeOne = async (sessionId: string) => {
    setError(null);
    setRevokingId(sessionId);
    try {
      await onRevokeSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      notify(t("sessions.revokedOne"), "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setError(null);
    setRevokingAll(true);
    try {
      const res = await onRevokeOtherSessions();
      setSessions((prev) => prev.filter((s) => s.current));
      notify(t("sessions.revokedOthers", { count: res.revokedCount }), "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setRevokingAll(false);
    }
  };

  const otherSessionsCount = sessions.filter((s) => !s.current).length;

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">{t("v2.sessions")}</h3>
          <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">{t("sessions.description")}</p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!isOnline || loading}
            onClick={() => void loadSessions()}
            aria-label={t("sessions.refresh")}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          {otherSessionsCount > 0 ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={!isOnline}
              loading={revokingAll}
              onClick={() => void handleRevokeOthers()}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {t("sessions.revokeAllOthers")}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2 text-xs text-[var(--vk-danger)]"
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="py-4 text-xs text-[var(--vk-fg-muted)]">{t("app.loading")}</div>
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-4 text-center text-xs text-[var(--vk-fg-muted)]">
          {t("sessions.empty")}
        </div>
      ) : (
        <div className="space-y-2.5">
          {sessions.map((s) => (
            <div
              key={s.id}
              data-testid={`session-row-${s.id}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 px-3.5 py-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--vk-surface-hover)] text-[var(--vk-fg-muted)]">
                  {s.deviceType === "desktop" ? (
                    <Monitor className="h-4 w-4" />
                  ) : (
                    <Globe className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{s.deviceName}</span>
                    <Badge variant="muted" className="text-[10px]">
                      {s.deviceType === "desktop" ? "Desktop" : "Web"} · {s.platform}
                    </Badge>
                    {s.current ? (
                      <Badge variant="accent" data-testid="session-current-badge">
                        {t("sessions.currentBadge")}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--vk-fg-muted)]">
                    {t("sessions.lastActive", {
                      date: new Date(s.lastActiveAt).toLocaleString(),
                    })}
                  </div>
                </div>
              </div>

              {!s.current ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!isOnline}
                  loading={revokingId === s.id}
                  onClick={() => void handleRevokeOne(s.id)}
                  className="text-[var(--vk-danger)]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {t("sessions.revoke")}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
