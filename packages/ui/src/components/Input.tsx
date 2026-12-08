import React from "react";
import { cn } from "./cn.js";

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", ...props }, ref) => {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "flex h-9 w-full rounded-lg border border-[var(--vk-border-strong)] bg-[var(--vk-bg-elevated)] px-3 py-1.5 text-[13px] text-[var(--vk-fg)] placeholder:text-[var(--vk-fg-subtle)] transition-colors duration-150 hover:border-[var(--vk-fg-subtle)] focus-visible:outline-none focus-visible:border-[var(--vk-accent)] focus-visible:ring-2 focus-visible:ring-[var(--vk-accent)]/20 disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        className={cn(
          "flex min-h-[88px] w-full rounded-lg border border-[var(--vk-border-strong)] bg-[var(--vk-bg-elevated)] px-3 py-2 text-[13px] text-[var(--vk-fg)] placeholder:text-[var(--vk-fg-subtle)] transition-colors duration-150 hover:border-[var(--vk-fg-subtle)] focus-visible:outline-none focus-visible:border-[var(--vk-accent)] focus-visible:ring-2 focus-visible:ring-[var(--vk-accent)]/20 disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export type LabelProps = React.LabelHTMLAttributes<HTMLLabelElement>;

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, ...props }, ref) => {
    return (
      <label
        ref={ref}
        className={cn("block text-xs font-medium text-[var(--vk-fg-muted)] mb-1.5", className)}
        {...props}
      />
    );
  },
);
Label.displayName = "Label";
