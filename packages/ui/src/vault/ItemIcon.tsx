import type { ItemType, VaultItem } from "@vaultkey/core";
import { CreditCard, FileText, Globe, KeyRound, UserSquare2, Wifi } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { cn } from "../components/cn.js";
import type { FaviconAdapter } from "../platform/types.js";
import { buildPublicFaviconCandidates, extractPrimaryDomain } from "./types.js";

export function TypeGlyph({ type, className }: { type: ItemType; className?: string }) {
  switch (type) {
    case "login":
      return <Globe className={className} />;
    case "card":
      return <CreditCard className={className} />;
    case "note":
      return <FileText className={className} />;
    case "identity":
      return <UserSquare2 className={className} />;
    case "wifi":
      return <Wifi className={className} />;
    case "license":
      return <KeyRound className={className} />;
  }
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const second = parts[1];
  if (!first) return "?";
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${second[0] ?? ""}`.toUpperCase();
}

export interface ItemIconProps {
  item: VaultItem;
  faviconAdapter?: FaviconAdapter;
  size?: "sm" | "md";
}

export function ItemIcon({ item, faviconAdapter, size = "sm" }: ItemIconProps) {
  const domain = extractPrimaryDomain(item);
  const syncCached = domain ? (faviconAdapter?.getCachedFaviconUrl?.(domain) ?? null) : null;

  const [adapterUrl, setAdapterUrl] = useState<string | null>(syncCached);
  const [adapterSettled, setAdapterSettled] = useState<boolean>(
    !faviconAdapter || !domain || Boolean(syncCached),
  );
  const [candidateIndex, setCandidateIndex] = useState(0);

  useEffect(() => {
    let active = true;
    const immediate = domain ? (faviconAdapter?.getCachedFaviconUrl?.(domain) ?? null) : null;
    setAdapterUrl(immediate);
    setCandidateIndex(0);

    if (!domain || !faviconAdapter) {
      setAdapterSettled(true);
      return;
    }

    if (immediate) {
      setAdapterSettled(true);
      return;
    }

    setAdapterSettled(false);
    void faviconAdapter
      .fetchFaviconUrl(domain)
      .then((url) => {
        if (active) {
          setAdapterUrl(url);
          setAdapterSettled(true);
          setCandidateIndex(0);
        }
      })
      .catch(() => {
        if (active) {
          setAdapterUrl(null);
          setAdapterSettled(true);
        }
      });
    return () => {
      active = false;
    };
  }, [domain, faviconAdapter]);

  const candidateUrls = useMemo(() => {
    if (!domain) return [];
    if (adapterUrl) {
      // Permanent cached data URL or backend blob URL — never re-fetch on reload
      if (adapterUrl.startsWith("data:") || adapterUrl.startsWith("blob:")) {
        return [adapterUrl];
      }
      const list = [adapterUrl];
      for (const fallback of buildPublicFaviconCandidates(domain)) {
        if (!list.includes(fallback)) {
          list.push(fallback);
        }
      }
      return list;
    }
    if (!adapterSettled) {
      return [];
    }
    return buildPublicFaviconCandidates(domain);
  }, [domain, adapterUrl, adapterSettled]);

  const activeFaviconUrl = candidateUrls[candidateIndex] ?? null;

  const boxClass = size === "md" ? "h-12 w-12 rounded-xl" : "h-9 w-9 rounded-[10px]";
  const iconClass = size === "md" ? "h-5 w-5" : "h-4 w-4";
  const isLogin = item.type === "login";

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden border",
        activeFaviconUrl
          ? "border-[var(--vk-border)] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
          : isLogin
            ? "border-[var(--vk-selected-border)]/70 bg-[var(--vk-accent-soft)] text-[var(--vk-accent-soft-fg)]"
            : "border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] text-[var(--vk-fg-muted)]",
        boxClass,
      )}
    >
      {activeFaviconUrl ? (
        <img
          src={activeFaviconUrl}
          alt={domain ? `${domain} logo` : ""}
          loading="lazy"
          referrerPolicy="no-referrer"
          className={cn("object-contain", size === "md" ? "h-7 w-7" : "h-5 w-5")}
          onError={() => setCandidateIndex((idx) => idx + 1)}
        />
      ) : isLogin ? (
        <span
          className={cn("font-semibold tracking-tight", size === "md" ? "text-sm" : "text-[11px]")}
        >
          {getInitials(item.name)}
        </span>
      ) : (
        <TypeGlyph type={item.type} className={iconClass} />
      )}
    </div>
  );
}
