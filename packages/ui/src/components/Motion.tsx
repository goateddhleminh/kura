import { AnimatePresence, motion, useAnimate, type Transition } from "framer-motion";
import { Check, Copy } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { cn } from "./cn.js";

const DIAL_TICKS = Array.from({ length: 12 }, (_, idx) => idx * 30);

/** Critically damped Apple-style UI spring (zero overshoot, instant response). */
export const SPRING_CRISP: Transition = {
  type: "spring",
  stiffness: 520,
  damping: 38,
  mass: 0.8,
};

/** Slightly livelier spring for deliberate tactile moments (favorite star, toast settle). */
export const SPRING_TACTILE: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 26,
  mass: 0.75,
};

/** Emil Kowalski's strong ease-out curve for crisp entrances & morphs. */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.23, 1, 0.32, 1];

export interface VaultTumblerEmblemProps {
  /** Increments as user types to gently click the outer tumbler dial. */
  activityStep?: number;
  /** True while Argon2id key derivation / network auth is running. */
  spinning?: boolean;
  /** Increments on invalid password/key to trigger a crisp physical shake. */
  errorCount?: number;
  /** Size in pixels (default 44). */
  size?: number;
  className?: string;
}

/**
 * VaultKey's bespoke interactive mechanical vault dial emblem.
 * Rotates subtly with typing cadence, orbits smoothly during Argon2id derivation,
 * and gives a physical spring shake on authentication error.
 */
export function VaultTumblerEmblem({
  activityStep = 0,
  spinning = false,
  errorCount = 0,
  size = 44,
  className,
}: VaultTumblerEmblemProps) {
  const dialAngle = activityStep * 15;
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const prevErrorCountRef = useRef(errorCount);

  useEffect(() => {
    if (errorCount > prevErrorCountRef.current && scope.current) {
      void animate(
        scope.current,
        { x: [0, -6, 6, -4, 4, 0] },
        { duration: 0.34, ease: EASE_OUT_EXPO },
      );
    }
    prevErrorCountRef.current = errorCount;
  }, [errorCount, animate, scope]);

  return (
    <div
      ref={scope}
      style={{ width: size, height: size }}
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-xl bg-[var(--vk-accent)] text-[var(--vk-accent-fg)] shadow-[var(--vk-shadow-sm)] select-none",
        className,
      )}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 44 44" fill="none">
        {/* Outer precision tumbler ring */}
        <motion.g
          style={{ originX: "22px", originY: "22px" }}
          animate={spinning ? { rotate: [dialAngle, dialAngle + 360] } : { rotate: dialAngle }}
          transition={
            spinning
              ? { repeat: Infinity, duration: 1.4, ease: "linear" }
              : { type: "spring", stiffness: 360, damping: 28 }
          }
        >
          <circle
            cx="22"
            cy="22"
            r="16.5"
            stroke="currentColor"
            strokeOpacity="0.32"
            strokeWidth="1.25"
            strokeDasharray={spinning ? "18 8" : undefined}
          />
          {DIAL_TICKS.map((deg) => (
            <line
              key={deg}
              x1="22"
              y1="6.8"
              x2="22"
              y2={deg % 90 === 0 ? "10.2" : "8.8"}
              stroke="currentColor"
              strokeOpacity={deg % 90 === 0 ? "0.95" : "0.45"}
              strokeWidth={deg % 90 === 0 ? "1.6" : "1.1"}
              strokeLinecap="round"
              transform={`rotate(${deg} 22 22)`}
            />
          ))}
        </motion.g>

        {/* Inner keyway core */}
        <circle cx="22" cy="20.2" r="3.4" stroke="currentColor" strokeWidth="1.75" />
        <path d="M22 23.8V28.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export interface SpecularCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

/**
 * Elevated surface with a subtle pointer-tracked specular rim highlight.
 * Uses direct CSS variable writes on pointermove (zero React re-renders).
 */
export function SpecularCard({ className, children, onPointerMove, ...props }: SpecularCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(e);
    if (e.pointerType !== "mouse") return;
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    el.style.setProperty("--vk-mx", `${x}%`);
    el.style.setProperty("--vk-my", `${y}%`);
  };

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      className={cn("vk-surface-elevated vk-specular-card rounded-xl", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface MorphCopyButtonProps {
  onCopy: () => Promise<void> | void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Tactile Copy button that morphs smoothly into a verified Checkmark with subtle blur-scale transition.
 */
export function MorphCopyButton({
  onCopy,
  ariaLabel,
  disabled = false,
  className,
}: MorphCopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = async () => {
    if (disabled) return;
    try {
      await onCopy();
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // Do not show copied confirmation if clipboard write fails
    }
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={() => void handleClick()}
      className={cn(
        "relative inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.94] disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
        copied
          ? "border-[var(--vk-success)]/35 bg-[var(--vk-success-soft)] text-[var(--vk-success)]"
          : "border-transparent bg-transparent text-[var(--vk-fg-muted)] hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)]",
        className,
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="check"
            initial={{ opacity: 0, scale: 0.72, filter: "blur(2px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.72, filter: "blur(2px)" }}
            transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
            className="inline-flex"
          >
            <Check className="h-4 w-4" />
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={{ opacity: 0, scale: 0.8, filter: "blur(2px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.8, filter: "blur(2px)" }}
            transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
            className="inline-flex"
          >
            <Copy className="h-4 w-4" />
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}
