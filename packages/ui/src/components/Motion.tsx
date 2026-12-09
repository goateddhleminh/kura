import { AnimatePresence, motion, useAnimate, type Transition } from "framer-motion";
import { Check, Copy } from "lucide-react";
import React, { useEffect, useId, useRef, useState } from "react";
import { cn } from "./cn.js";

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
 * VaultKey's signature faceted shield-key brand emblem (inspired by ProtonPass & NordPass).
 * Gives a subtle mechanical pulse on typing cadence, orbits a luminous verification ring
 * during Argon2id derivation / sync, and shakes physically on auth error.
 */
export function VaultTumblerEmblem({
  activityStep = 0,
  spinning = false,
  errorCount = 0,
  size = 44,
  className,
}: VaultTumblerEmblemProps) {
  const uid = useId().replace(/:/g, "");
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const prevErrorCountRef = useRef(errorCount);
  const prevActivityRef = useRef(activityStep);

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

  useEffect(() => {
    if (activityStep !== prevActivityRef.current && activityStep > 0 && scope.current) {
      void animate(
        scope.current,
        { scale: [1, 1.045, 1] },
        { duration: 0.16, ease: EASE_OUT_EXPO },
      );
    }
    prevActivityRef.current = activityStep;
  }, [activityStep, animate, scope]);

  return (
    <div
      ref={scope}
      style={{ width: size, height: size }}
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-xl shadow-[var(--vk-shadow-sm)] select-none overflow-hidden",
        className,
      )}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 1024 1024" fill="none">
        <defs>
          <linearGradient
            id={`${uid}-bg`}
            x1="110"
            y1="76"
            x2="920"
            y2="948"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#09090B" />
            <stop offset="32%" stopColor="#18181B" />
            <stop offset="72%" stopColor="#27272A" />
            <stop offset="100%" stopColor="#0A0A0C" />
          </linearGradient>
          <radialGradient
            id={`${uid}-glow`}
            cx="0"
            cy="0"
            r="1"
            gradientUnits="userSpaceOnUse"
            gradientTransform="translate(260 190) rotate(42) scale(740 620)"
          >
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
            <stop offset="55%" stopColor="#E4E4E7" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#09090B" stopOpacity="0" />
          </radialGradient>
          <linearGradient
            id={`${uid}-back`}
            x1="420"
            y1="184"
            x2="812"
            y2="754"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.44" />
            <stop offset="55%" stopColor="#D4D4D8" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#A1A1AA" stopOpacity="0.10" />
          </linearGradient>
          <linearGradient
            id={`${uid}-front`}
            x1="280"
            y1="226"
            x2="720"
            y2="834"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="70%" stopColor="#F4F4F5" />
            <stop offset="100%" stopColor="#E4E4E7" />
          </linearGradient>
          <linearGradient
            id={`${uid}-facet`}
            x1="496"
            y1="236"
            x2="752"
            y2="796"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#A1A1AA" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#52525B" stopOpacity="0.26" />
          </linearGradient>
          <linearGradient
            id={`${uid}-key`}
            x1="496"
            y1="398"
            x2="496"
            y2="682"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#18181B" />
            <stop offset="52%" stopColor="#09090B" />
            <stop offset="100%" stopColor="#000000" />
          </linearGradient>
        </defs>

        <rect width="1024" height="1024" fill={`url(#${uid}-bg)`} />
        <rect width="1024" height="1024" fill={`url(#${uid}-glow)`} />

        {/* Back layered frosted monochrome shield */}
        <path
          d="M568 156 L802 240 C816 245 826 259 826 274 V454 C826 602 716 716 568 770 C420 716 310 602 310 454 V274 C310 259 320 245 334 240 Z"
          fill={`url(#${uid}-back)`}
          stroke="#FFFFFF"
          strokeOpacity="0.34"
          strokeWidth="12"
        />

        {/* Front crisp vaulted shield */}
        <path
          d="M494 214 L742 306 C756 311 766 325 766 340 V522 C766 676 652 790 494 844 C336 790 222 676 222 522 V340 C222 325 232 311 246 306 Z"
          fill={`url(#${uid}-front)`}
        />
        <path
          d="M494 214 L742 306 C756 311 766 325 766 340 V522 C766 676 652 790 494 844 Z"
          fill={`url(#${uid}-facet)`}
        />

        {/* Precision carved keyhole */}
        <path
          d="M494 390 C451 390 416 425 416 468 C416 497 432 523 456 536 L443 652 C441 668 454 682 470 682 H518 C534 682 547 668 545 652 L532 536 C556 523 572 497 572 468 C572 425 537 390 494 390 Z"
          fill={`url(#${uid}-key)`}
        />

        {/* Luminous orbital activity ring when Argon2id derivation or sync is running */}
        {spinning ? (
          <motion.circle
            cx="512"
            cy="512"
            r="456"
            stroke="#FFFFFF"
            strokeOpacity="0.72"
            strokeWidth="28"
            strokeLinecap="round"
            strokeDasharray="640 2220"
            style={{ originX: "512px", originY: "512px" }}
            animate={{ rotate: [0, 360] }}
            transition={{ repeat: Infinity, duration: 1.15, ease: "linear" }}
          />
        ) : null}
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
