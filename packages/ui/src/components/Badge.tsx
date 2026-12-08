import React from "react";
import { cn } from "./cn.js";

export type BadgeVariant = "default" | "accent" | "warning" | "danger" | "muted" | "success";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  default: "bg-[var(--vk-bg-subtle)] text-[var(--vk-fg-muted)] border-[var(--vk-border)]",
  accent:
    "bg-[var(--vk-accent-soft)] text-[var(--vk-accent-soft-fg)] border-[var(--vk-selected-border)]",
  success: "bg-[var(--vk-success-soft)] text-[var(--vk-success)] border-[var(--vk-success)]/25",
  warning: "bg-[var(--vk-warning-soft)] text-[var(--vk-warning)] border-[var(--vk-warning)]/25",
  danger: "bg-[var(--vk-danger-soft)] text-[var(--vk-danger)] border-[var(--vk-danger)]/25",
  muted: "bg-transparent text-[var(--vk-fg-subtle)] border-[var(--vk-border)]",
};

export function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight vk-tabular",
        BADGE_CLASSES[variant],
        className,
      )}
      {...props}
    />
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("vk-surface rounded-xl", className)} {...props} />;
}
