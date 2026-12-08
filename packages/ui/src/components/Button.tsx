import React from "react";
import { cn } from "./cn.js";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "outline";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--vk-accent)] text-[var(--vk-accent-fg)] border border-transparent hover:bg-[var(--vk-accent-hover)] shadow-[var(--vk-shadow-sm)] font-medium",
  secondary:
    "bg-[var(--vk-bg-elevated)] text-[var(--vk-fg)] border border-[var(--vk-border-strong)] hover:bg-[var(--vk-bg-subtle)] shadow-[var(--vk-shadow-sm)] font-medium",
  outline:
    "bg-transparent text-[var(--vk-fg)] border border-[var(--vk-border-strong)] hover:bg-[var(--vk-surface-hover)] font-medium",
  ghost:
    "bg-transparent text-[var(--vk-fg-muted)] border border-transparent hover:text-[var(--vk-fg)] hover:bg-[var(--vk-surface-hover)] font-medium",
  danger:
    "bg-[var(--vk-danger-soft)] text-[var(--vk-danger)] border border-[var(--vk-danger)]/30 hover:bg-[var(--vk-danger)] hover:text-white font-medium",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-xs rounded-lg gap-1.5",
  md: "h-9 px-3.5 text-[13px] rounded-lg gap-1.5",
  lg: "h-10 px-4 text-sm rounded-lg gap-2",
  icon: "h-8 w-8 rounded-lg justify-center",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = "primary", size = "md", loading = false, disabled, children, ...props },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center whitespace-nowrap transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-[var(--vk-accent)] focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          className,
        )}
        {...props}
      >
        {loading ? (
          <span
            aria-hidden="true"
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
          />
        ) : null}
        {children}
      </button>
    );
  },
);

Button.displayName = "Button";
