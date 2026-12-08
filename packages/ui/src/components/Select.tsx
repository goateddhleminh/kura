import React from "react";
import { cn } from "./cn.js";

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => {
    return (
      <select
        ref={ref}
        className={cn(
          "flex h-9 w-full rounded-lg border border-[var(--vk-border-strong)] bg-[var(--vk-bg-elevated)] px-2.5 py-1.5 text-[13px] text-[var(--vk-fg)] transition-colors duration-150 hover:border-[var(--vk-fg-subtle)] focus-visible:outline-none focus-visible:border-[var(--vk-accent)] focus-visible:ring-2 focus-visible:ring-[var(--vk-accent)]/20 disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      >
        {children}
      </select>
    );
  },
);
Select.displayName = "Select";
