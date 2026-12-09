import type { LoginMethod } from "@vaultkey/core";
import { KeyRound, Link2 } from "lucide-react";
import React from "react";
import { cn } from "../components/cn.js";
import { getLoginMethodMeta } from "./types.js";

export function GoogleGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3a7.17 7.17 0 0 1-10.67-3.77H1.4v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.39 14.32a7.2 7.2 0 0 1 0-4.64V6.59H1.4a12 12 0 0 0 0 10.82l3.99-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.4 6.59l3.99 3.09A7.16 7.16 0 0 1 12 4.75Z"
      />
    </svg>
  );
}

export interface LoginMethodBadgeProps {
  method: LoginMethod | undefined;
  compact?: boolean;
  className?: string;
}

export function LoginMethodBadge({ method, compact = false, className }: LoginMethodBadgeProps) {
  if (!method || method === "password") return null;
  const meta = getLoginMethodMeta(method);

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-medium",
        method === "google"
          ? "border-white/25 bg-white/14 text-white"
          : "border-sky-300/25 bg-sky-400/15 text-sky-100",
        compact ? "px-1.5 py-0 text-[10px] leading-4" : "px-2.5 py-0.5 text-[11px]",
        className,
      )}
    >
      {method === "google" ? (
        <GoogleGlyph className={compact ? "h-2.5 w-2.5 shrink-0" : "h-3.5 w-3.5 shrink-0"} />
      ) : (
        <Link2 className={compact ? "h-2.5 w-2.5 shrink-0" : "h-3 w-3 shrink-0"} />
      )}
      <span>{compact ? meta.shortLabel : meta.labelEn}</span>
    </span>
  );
}

export function LoginMethodIcon({
  method,
  className = "h-4 w-4",
}: {
  method: LoginMethod | undefined;
  className?: string;
}) {
  if (method === "google") {
    return <GoogleGlyph className={className} />;
  }
  if (!method || method === "password") {
    return <KeyRound className={className} />;
  }
  return <Link2 className={className} />;
}
