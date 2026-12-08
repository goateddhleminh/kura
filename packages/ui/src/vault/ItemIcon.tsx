import type { ItemType, VaultItem } from "@vaultkey/core";
import { CreditCard, FileText, Globe, KeyRound, UserSquare2, Wifi } from "lucide-react";
import React, { useEffect, useState } from "react";
import { cn } from "../components/cn.js";
import type { FaviconAdapter } from "../platform/types.js";
import { extractPublicDomain } from "./types.js";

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
  const domain = item.type === "login" ? extractPublicDomain(item.urls[0]) : null;
  const [faviconUrl, setFaviconUrl] = useState<string | null>(null);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    let active = true;
    setErrored(false);
    if (!domain || !faviconAdapter) {
      setFaviconUrl(null);
      return;
    }
    void faviconAdapter
      .fetchFaviconUrl(domain)
      .then((url) => {
        if (active) {
          setFaviconUrl(url);
        }
      })
      .catch(() => {
        if (active) {
          setFaviconUrl(null);
        }
      });
    return () => {
      active = false;
    };
  }, [domain, faviconAdapter]);

  const boxClass = size === "md" ? "h-11 w-11 rounded-xl" : "h-8 w-8 rounded-lg";
  const iconClass = size === "md" ? "h-5 w-5" : "h-4 w-4";
  const isLogin = item.type === "login";

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden border",
        isLogin
          ? "border-[var(--vk-selected-border)]/70 bg-[var(--vk-accent-soft)] text-[var(--vk-accent-soft-fg)]"
          : "border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] text-[var(--vk-fg-muted)]",
        boxClass,
      )}
    >
      {faviconUrl && !errored ? (
        <img
          src={faviconUrl}
          alt=""
          className={cn("object-contain rounded-sm", size === "md" ? "h-6 w-6" : "h-4 w-4")}
          onError={() => setErrored(true)}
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
