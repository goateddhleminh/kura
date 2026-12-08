import { estimatePasswordStrength } from "@vaultkey/core";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CopyCheck,
  KeyRound,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, EASE_OUT_EXPO } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { DecryptedItemEntry } from "../vault/types.js";

export type WatchtowerCategory = "all" | "compromised" | "weak" | "reused" | "old" | "missing2fa";

export interface WatchtowerFinding {
  itemId: string;
  name: string;
  subtitle: string;
  itemType: "login" | "wifi";
  weak: boolean;
  strengthScore: number | null;
  reused: boolean;
  reuseCount: number;
  old: boolean;
  ageDays: number | null;
  missing2fa: boolean;
  compromisedCount: number;
}

export interface WatchtowerDashboardProps {
  items: DecryptedItemEntry[];
  isOnline: boolean;
  onCheckHibpPrefix?: (prefix5: string) => Promise<string>;
}

const OLD_PASSWORD_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

async function computeSha1UpperHex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function parseHibpSuffixCounts(body: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const suffix = line.slice(0, colonIdx).trim().toUpperCase();
    const count = Number.parseInt(line.slice(colonIdx + 1).trim(), 10);
    if (suffix && Number.isFinite(count) && count > 0) {
      map.set(suffix, count);
    }
  }
  return map;
}

function getItemPassword(entry: DecryptedItemEntry): string {
  if (entry.item.type === "login") return entry.item.password;
  if (entry.item.type === "wifi") return entry.item.password;
  return "";
}

export function WatchtowerDashboard({
  items,
  isOnline,
  onCheckHibpPrefix,
}: WatchtowerDashboardProps) {
  const { t } = useTranslation();

  const [selectedCategory, setSelectedCategory] = useState<WatchtowerCategory>("all");
  const [breachMap, setBreachMap] = useState<Record<string, number>>({});
  const [scanningHibp, setScanningHibp] = useState(false);
  const [hibpCheckedAt, setHibpCheckedAt] = useState<string | null>(null);
  const [hibpError, setHibpError] = useState<string | null>(null);

  const prefixCacheRef = useRef<Map<string, Map<string, number>>>(new Map());

  const activePasswordEntries = useMemo(
    () => items.filter((e) => !e.deletedAt && (e.item.type === "login" || e.item.type === "wifi")),
    [items],
  );

  const uniquePasswords = useMemo(() => {
    const set = new Set<string>();
    for (const entry of activePasswordEntries) {
      const pw = getItemPassword(entry);
      if (pw.length > 0) {
        set.add(pw);
      }
    }
    return Array.from(set);
  }, [activePasswordEntries]);

  const runHibpScan = useCallback(
    async (forceRefresh = false) => {
      if (!onCheckHibpPrefix || !isOnline || uniquePasswords.length === 0) {
        return;
      }

      setScanningHibp(true);
      setHibpError(null);

      try {
        if (forceRefresh) {
          prefixCacheRef.current.clear();
        }

        const pwHashes = await Promise.all(
          uniquePasswords.map(async (pw) => {
            const sha1 = await computeSha1UpperHex(pw);
            return {
              pw,
              prefix: sha1.slice(0, 5),
              suffix: sha1.slice(5),
            };
          }),
        );

        const missingPrefixes = Array.from(
          new Set(pwHashes.map((h) => h.prefix).filter((p) => !prefixCacheRef.current.has(p))),
        );

        await Promise.all(
          missingPrefixes.map(async (prefix) => {
            const rawText = await onCheckHibpPrefix(prefix);
            prefixCacheRef.current.set(prefix, parseHibpSuffixCounts(rawText));
          }),
        );

        const nextBreaches: Record<string, number> = {};
        for (const h of pwHashes) {
          const suffixMap = prefixCacheRef.current.get(h.prefix);
          const count = suffixMap?.get(h.suffix) ?? 0;
          if (count > 0) {
            nextBreaches[h.pw] = count;
          }
        }

        setBreachMap(nextBreaches);
        setHibpCheckedAt(new Date().toISOString());
      } catch (err) {
        setHibpError(err instanceof Error ? err.message : t("watchtower.hibpError"));
      } finally {
        setScanningHibp(false);
      }
    },
    [onCheckHibpPrefix, isOnline, uniquePasswords, t],
  );

  useEffect(() => {
    if (isOnline && onCheckHibpPrefix && uniquePasswords.length > 0) {
      void runHibpScan(false);
    } else if (uniquePasswords.length === 0) {
      setBreachMap({});
    }
  }, [isOnline, onCheckHibpPrefix, uniquePasswords, runHibpScan]);

  const analysis = useMemo(() => {
    const passwordCounts = new Map<string, number>();
    for (const entry of activePasswordEntries) {
      const pw = getItemPassword(entry);
      if (pw.length > 0) {
        passwordCounts.set(pw, (passwordCounts.get(pw) ?? 0) + 1);
      }
    }

    const nowMs = Date.now();
    const findings: WatchtowerFinding[] = [];
    let weakCount = 0;
    let reusedCount = 0;
    let oldCount = 0;
    let missing2faCount = 0;
    let compromisedCount = 0;

    for (const entry of activePasswordEntries) {
      const { item } = entry;
      if (item.type !== "login" && item.type !== "wifi") continue;
      const pw = item.password;
      const userInputs =
        item.type === "login"
          ? [item.name, item.username].filter(Boolean)
          : [item.name, item.ssid].filter(Boolean);

      const strength = pw.length > 0 ? estimatePasswordStrength(pw, userInputs) : null;
      const weak = pw.length === 0 || (strength !== null && strength.score <= 2);
      const reuseCount = pw.length > 0 ? (passwordCounts.get(pw) ?? 1) : 0;
      const reused = reuseCount > 1;

      let old = false;
      let ageDays: number | null = null;
      if (item.type === "login" && pw.length > 0) {
        const refTs = Date.parse(item.passwordUpdatedAt ?? item.updatedAt);
        if (Number.isFinite(refTs)) {
          const diffDays = Math.floor((nowMs - refTs) / DAY_MS);
          ageDays = Math.max(0, diffDays);
          old = nowMs - refTs > OLD_PASSWORD_DAYS * DAY_MS;
        }
      }

      const missing2fa = item.type === "login" && !(item.totp && item.totp.trim().length > 0);
      const breached = pw.length > 0 ? (breachMap[pw] ?? 0) : 0;

      if (weak) weakCount += 1;
      if (reused) reusedCount += 1;
      if (old) oldCount += 1;
      if (missing2fa) missing2faCount += 1;
      if (breached > 0) compromisedCount += 1;

      if (weak || reused || old || missing2fa || breached > 0) {
        findings.push({
          itemId: item.id,
          name: item.name,
          subtitle: item.type === "login" ? item.username || item.urls[0] || "" : item.ssid,
          itemType: item.type as "login" | "wifi",
          weak,
          strengthScore: pw.length === 0 ? 0 : (strength?.score ?? null),
          reused,
          reuseCount,
          old,
          ageDays,
          missing2fa,
          compromisedCount: breached,
        });
      }
    }

    const total = activePasswordEntries.length;
    let score = 100;
    if (total > 0) {
      const loginCount = Math.max(
        1,
        activePasswordEntries.filter((e) => e.item.type === "login").length,
      );
      const penalty =
        (compromisedCount / total) * 45 +
        (weakCount / total) * 28 +
        (reusedCount / total) * 18 +
        (oldCount / total) * 10 +
        (missing2faCount / loginCount) * 10;
      score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
    }

    return {
      total,
      score,
      weakCount,
      reusedCount,
      oldCount,
      missing2faCount,
      compromisedCount,
      findings,
    };
  }, [activePasswordEntries, breachMap]);

  const visibleFindings = useMemo(() => {
    switch (selectedCategory) {
      case "compromised":
        return analysis.findings.filter((f) => f.compromisedCount > 0);
      case "weak":
        return analysis.findings.filter((f) => f.weak);
      case "reused":
        return analysis.findings.filter((f) => f.reused);
      case "old":
        return analysis.findings.filter((f) => f.old);
      case "missing2fa":
        return analysis.findings.filter((f) => f.missing2fa);
      case "all":
        return analysis.findings;
    }
  }, [analysis.findings, selectedCategory]);

  const scoreTone =
    analysis.score >= 80
      ? "text-[var(--vk-accent)]"
      : analysis.score >= 50
        ? "text-[var(--vk-warning)]"
        : "text-[var(--vk-danger)]";

  const categories: Array<{
    key: WatchtowerCategory;
    label: string;
    count: number;
    icon: React.ReactNode;
    accentClass: string;
  }> = [
    {
      key: "compromised",
      label: t("watchtower.compromised"),
      count: analysis.compromisedCount,
      icon: <ShieldAlert className="h-4 w-4" />,
      accentClass:
        analysis.compromisedCount > 0 ? "text-[var(--vk-danger)]" : "text-[var(--vk-accent)]",
    },
    {
      key: "weak",
      label: t("watchtower.weak"),
      count: analysis.weakCount,
      icon: <AlertTriangle className="h-4 w-4" />,
      accentClass: analysis.weakCount > 0 ? "text-[var(--vk-warning)]" : "text-[var(--vk-accent)]",
    },
    {
      key: "reused",
      label: t("watchtower.reused"),
      count: analysis.reusedCount,
      icon: <CopyCheck className="h-4 w-4" />,
      accentClass:
        analysis.reusedCount > 0 ? "text-[var(--vk-warning)]" : "text-[var(--vk-accent)]",
    },
    {
      key: "old",
      label: t("watchtower.old"),
      count: analysis.oldCount,
      icon: <Clock className="h-4 w-4" />,
      accentClass: analysis.oldCount > 0 ? "text-[var(--vk-warning)]" : "text-[var(--vk-accent)]",
    },
    {
      key: "missing2fa",
      label: t("watchtower.missing2fa"),
      count: analysis.missing2faCount,
      icon: <Smartphone className="h-4 w-4" />,
      accentClass:
        analysis.missing2faCount > 0 ? "text-[var(--vk-fg-muted)]" : "text-[var(--vk-accent)]",
    },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[var(--vk-bg-subtle)] p-6 sm:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--vk-fg)]">
              {t("watchtower.title")}
            </h2>
            <p className="mt-1 text-xs text-[var(--vk-fg-muted)]">{t("watchtower.subtitle")}</p>
          </div>

          {onCheckHibpPrefix ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={scanningHibp}
              disabled={!isOnline || uniquePasswords.length === 0}
              onClick={() => void runHibpScan(true)}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", scanningHibp && "animate-spin")} />
              {scanningHibp ? t("watchtower.scanningBreaches") : t("watchtower.scanBreaches")}
            </Button>
          ) : null}
        </div>

        {/* Score Summary Card */}
        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                <svg
                  width="64"
                  height="64"
                  viewBox="0 0 64 64"
                  className="-rotate-90"
                  aria-hidden="true"
                >
                  <circle
                    cx="32"
                    cy="32"
                    r="26"
                    fill="none"
                    stroke="var(--vk-border)"
                    strokeWidth="5"
                  />
                  <motion.circle
                    cx="32"
                    cy="32"
                    r="26"
                    fill="none"
                    stroke={
                      analysis.score >= 80
                        ? "var(--vk-success)"
                        : analysis.score >= 50
                          ? "var(--vk-warning)"
                          : "var(--vk-danger)"
                    }
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 26}
                    initial={{ strokeDashoffset: 2 * Math.PI * 26 }}
                    animate={{
                      strokeDashoffset: 2 * Math.PI * 26 * (1 - analysis.score / 100),
                    }}
                    transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
                  />
                </svg>
                <Shield className={cn("absolute h-5 w-5", scoreTone)} />
              </div>
              <div>
                <div className="text-xs font-medium text-[var(--vk-fg-muted)]">
                  {t("watchtower.securityScore")}
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span
                    data-testid="watchtower-score"
                    className={cn("text-4xl font-semibold tracking-tight vk-tabular", scoreTone)}
                  >
                    {analysis.score}
                  </span>
                  <span className="text-sm text-[var(--vk-fg-muted)]">/ 100</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--vk-fg-muted)]">
                  <span>{t("watchtower.scannedItems", { count: analysis.total })}</span>
                  {hibpCheckedAt ? <span>{t("watchtower.hibpPrivacyNote")}</span> : null}
                </div>
              </div>
            </div>

            <div className="w-full sm:w-56 space-y-1.5">
              <div className="flex justify-between text-xs text-[var(--vk-fg-muted)]">
                <span>{t("watchtower.healthLabel")}</span>
                <span className="font-medium text-[var(--vk-fg)] vk-tabular">
                  {analysis.score}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--vk-border)]">
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{
                    width: `${analysis.score}%`,
                    backgroundColor:
                      analysis.score >= 80
                        ? "var(--vk-success)"
                        : analysis.score >= 50
                          ? "var(--vk-warning)"
                          : "var(--vk-danger)",
                  }}
                />
              </div>
            </div>
          </div>

          {hibpError ? (
            <div className="mt-4 rounded-xl border border-[var(--vk-warning)]/30 bg-[var(--vk-warning-soft)] px-3.5 py-2 text-xs text-[var(--vk-warning)]">
              {hibpError}
            </div>
          ) : null}

          {!isOnline ? (
            <div className="mt-4 rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 px-3.5 py-2 text-xs text-[var(--vk-fg-muted)]">
              {t("watchtower.offlineHibpHint")}
            </div>
          ) : null}
        </Card>

        {/* Category Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {categories.map((cat) => {
            const active = selectedCategory === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                data-testid={`watchtower-cat-${cat.key}`}
                onClick={() => setSelectedCategory((prev) => (prev === cat.key ? "all" : cat.key))}
                className={cn(
                  "flex flex-col items-start rounded-xl border p-4 text-left transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] cursor-pointer",
                  active
                    ? "border-[var(--vk-selected-border)] bg-[var(--vk-selected-bg)] shadow-[var(--vk-shadow-sm)]"
                    : "border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] hover:border-[var(--vk-border-strong)]",
                )}
              >
                <div className={cn("mb-2 flex items-center gap-1.5", cat.accentClass)}>
                  {cat.icon}
                </div>
                <div className="text-2xl font-semibold tabular-nums">{cat.count}</div>
                <div className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">{cat.label}</div>
              </button>
            );
          })}
        </div>

        {/* Findings List */}
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {selectedCategory === "all"
                ? t("watchtower.allFindings", { count: visibleFindings.length })
                : t("watchtower.filteredFindings", {
                    category: categories.find((c) => c.key === selectedCategory)?.label ?? "",
                    count: visibleFindings.length,
                  })}
            </h3>
            {selectedCategory !== "all" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedCategory("all")}
              >
                {t("watchtower.showAll")}
              </Button>
            ) : null}
          </div>

          {analysis.total === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--vk-fg-muted)]">
              {t("watchtower.emptyVault")}
            </div>
          ) : visibleFindings.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <CheckCircle2 className="h-8 w-8 text-[var(--vk-accent)]" />
              <div className="text-sm font-medium">{t("watchtower.noIssuesTitle")}</div>
              <p className="text-xs text-[var(--vk-fg-muted)]">
                {t("watchtower.noIssuesSubtitle")}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--vk-border)]">
              {visibleFindings.map((finding) => (
                <div
                  key={finding.itemId}
                  data-testid={`watchtower-finding-${finding.itemId}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)] text-[var(--vk-fg-muted)]">
                      {finding.compromisedCount > 0 ? (
                        <ShieldAlert className="h-4 w-4 text-[var(--vk-danger)]" />
                      ) : (
                        <KeyRound className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{finding.name}</span>
                        <Badge variant="muted" className="text-[10px]">
                          {t(`vault.itemTypes.${finding.itemType}`)}
                        </Badge>
                      </div>
                      {finding.subtitle ? (
                        <div className="truncate text-xs text-[var(--vk-fg-muted)]">
                          {finding.subtitle}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {finding.compromisedCount > 0 ? (
                      <Badge variant="danger">
                        {t("watchtower.badgeCompromised", { count: finding.compromisedCount })}
                      </Badge>
                    ) : null}
                    {finding.weak ? (
                      <Badge variant="warning">
                        {t("watchtower.badgeWeak", { score: finding.strengthScore ?? 0 })}
                      </Badge>
                    ) : null}
                    {finding.reused ? (
                      <Badge variant="warning">
                        {t("watchtower.badgeReused", { count: finding.reuseCount })}
                      </Badge>
                    ) : null}
                    {finding.old ? (
                      <Badge variant="warning">
                        {t("watchtower.badgeOld", { days: finding.ageDays ?? OLD_PASSWORD_DAYS })}
                      </Badge>
                    ) : null}
                    {finding.missing2fa ? (
                      <Badge variant="muted">{t("watchtower.badgeMissing2fa")}</Badge>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          {analysis.total > 0 && analysis.findings.length === 0 ? (
            <div className="flex items-center justify-center gap-2 pt-2 text-xs text-[var(--vk-accent)]">
              <ShieldCheck className="h-4 w-4" />
              <span>{t("watchtower.allGood")}</span>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
