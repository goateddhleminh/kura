import React from "react";
import { cn } from "./cn.js";

export interface WindowControls {
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onStartDragging?: () => void;
}

export interface MacWindowControlsProps {
  controls: WindowControls;
  className?: string;
}

/**
 * Authentic macOS traffic-light window controls (Close, Minimize, Maximize/Restore).
 * Hovering over the group reveals all three crisp inner glyphs simultaneously.
 */
export function MacWindowControls({ controls, className }: MacWindowControlsProps) {
  return (
    <div
      className={cn("group/traffic flex shrink-0 items-center gap-[7px]", className)}
      role="group"
      aria-label="Window controls"
      data-testid="mac-window-controls"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Close window"
        title="Close"
        onClick={controls.onClose}
        className="flex h-[12px] w-[12px] items-center justify-center rounded-full bg-[#FF5F57] ring-1 ring-black/15 transition-transform duration-100 active:scale-90 cursor-pointer"
      >
        <svg
          viewBox="0 0 8 8"
          className="h-[7px] w-[7px] text-[#4D0000] opacity-0 transition-opacity duration-100 group-hover/traffic:opacity-100"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        >
          <path d="M1.5 1.5L6.5 6.5M6.5 1.5L1.5 6.5" />
        </svg>
      </button>

      <button
        type="button"
        aria-label="Minimize window"
        title="Minimize"
        onClick={controls.onMinimize}
        className="flex h-[12px] w-[12px] items-center justify-center rounded-full bg-[#FEBC2E] ring-1 ring-black/15 transition-transform duration-100 active:scale-90 cursor-pointer"
      >
        <svg
          viewBox="0 0 8 8"
          className="h-[7px] w-[7px] text-[#995700] opacity-0 transition-opacity duration-100 group-hover/traffic:opacity-100"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <path d="M1.3 4H6.7" />
        </svg>
      </button>

      <button
        type="button"
        aria-label="Maximize or restore window"
        title="Maximize / Restore"
        onClick={controls.onToggleMaximize}
        className="flex h-[12px] w-[12px] items-center justify-center rounded-full bg-[#28C840] ring-1 ring-black/15 transition-transform duration-100 active:scale-90 cursor-pointer"
      >
        <svg
          viewBox="0 0 8 8"
          className="h-[7px] w-[7px] text-[#006500] opacity-0 transition-opacity duration-100 group-hover/traffic:opacity-100"
          fill="currentColor"
        >
          <path d="M1.5 1.5H4.8L1.5 4.8V1.5ZM6.5 6.5H3.2L6.5 3.2V6.5Z" />
        </svg>
      </button>
    </div>
  );
}
