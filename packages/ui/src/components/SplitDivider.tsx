import React, { useEffect, useRef, useState } from "react";
import { cn } from "./cn.js";

export interface SplitDividerProps {
  label: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  onChange: (next: number) => void;
  onCommit: (finalValue: number) => void;
  testId?: string;
  className?: string;
}

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, val));
}

/**
 * Zero-layout-width vertical split pane divider with a generous 10px hit strip,
 * 1:1 window-tracked dragging, keyboard resizing, and double-click reset.
 */
export function SplitDivider({
  label,
  value,
  min,
  max,
  defaultValue,
  onChange,
  onCommit,
  testId,
  className,
}: SplitDividerProps) {
  const [dragging, setDragging] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const callbacksRef = useRef({ onChange, onCommit, min, max });
  callbacksRef.current = { onChange, onCommit, min, max };

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const beginDrag = (startX: number, mode: "mouse" | "touch") => {
    cleanupRef.current?.();
    const startValue = value;
    let latestValue = startValue;

    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const updateFromClientX = (clientX: number) => {
      const { onChange: handleChange, min: curMin, max: curMax } = callbacksRef.current;
      const next = clamp(Math.round(startValue + (clientX - startX)), curMin, curMax);
      if (next !== latestValue) {
        latestValue = next;
        handleChange(next);
      }
    };

    const onMouseMove = (ev: MouseEvent) => updateFromClientX(ev.clientX);
    const onTouchMove = (ev: TouchEvent) => {
      const touch = ev.touches[0];
      if (touch) updateFromClientX(touch.clientX);
    };

    const finish = () => {
      cleanup();
      if (latestValue !== startValue) {
        callbacksRef.current.onCommit(latestValue);
      }
    };

    const cleanup = () => {
      if (mode === "mouse") {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", finish);
      } else {
        window.removeEventListener("touchmove", onTouchMove);
        window.removeEventListener("touchend", finish);
        window.removeEventListener("touchcancel", finish);
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDragging(false);
      cleanupRef.current = null;
    };

    cleanupRef.current = cleanup;
    if (mode === "mouse") {
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", finish);
    } else {
      window.addEventListener("touchmove", onTouchMove, { passive: true });
      window.addEventListener("touchend", finish);
      window.addEventListener("touchcancel", finish);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    beginDrag(e.clientX, "mouse");
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    beginDrag(touch.clientX, "touch");
  };

  const handleDoubleClick = () => {
    const resetVal = clamp(defaultValue, min, max);
    onChange(resetVal);
    onCommit(resetVal);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 16;
    let next: number | null = null;
    if (e.key === "ArrowLeft") {
      next = clamp(value - step, min, max);
    } else if (e.key === "ArrowRight") {
      next = clamp(value + step, min, max);
    } else if (e.key === "Home") {
      next = min;
    } else if (e.key === "End") {
      next = max;
    } else if (e.key === "Enter" || e.key === "0") {
      next = clamp(defaultValue, min, max);
    }
    if (next !== null) {
      e.preventDefault();
      onChange(next);
      onCommit(next);
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      data-testid={testId}
      title={`${label} (drag to resize, double-click to reset)`}
      onMouseDown={handleMouseDown}
      onTouchStart={handleTouchStart}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      className={cn("group relative z-20 hidden w-0 shrink-0 select-none md:flex", className)}
    >
      {/* Generous 10px invisible grab hit strip centered directly over the pane seam */}
      <div className="absolute inset-y-0 -left-[5px] flex w-[10px] cursor-col-resize items-center justify-center">
        <div
          className={cn(
            "h-full w-[3px] rounded-full transition-colors duration-150",
            dragging
              ? "bg-white/75 shadow-[0_0_10px_rgba(255,255,255,0.45)]"
              : "bg-transparent group-hover:bg-white/40 group-focus-visible:bg-white/60",
          )}
        />
      </div>
    </div>
  );
}
