import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "./cn.js";
import { EASE_OUT_EXPO, SPRING_TACTILE } from "./Motion.js";

export type ToastVariant = "info" | "success" | "error";

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

export interface ToastContextValue {
  notify: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing) {
      clearTimeout(existing);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, variant: ToastVariant = "info") => {
      const id =
        typeof globalThis.crypto?.randomUUID === "function"
          ? globalThis.crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;
      setToasts((prev) => {
        if (prev.length >= 4) {
          for (const dropped of prev.slice(0, prev.length - 3)) {
            const droppedTimer = timersRef.current.get(dropped.id);
            if (droppedTimer) {
              clearTimeout(droppedTimer);
              timersRef.current.delete(dropped.id);
            }
          }
        }
        return [...prev.slice(-3), { id, message, variant }];
      });
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        dismiss(id);
      }, 3500);
      timersRef.current.set(id, timer);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex max-w-sm flex-col gap-2"
      >
        <AnimatePresence initial={false}>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              layout
              role="status"
              initial={{ opacity: 0, y: 14, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{
                opacity: 0,
                y: 8,
                scale: 0.96,
                transition: { duration: 0.14, ease: EASE_OUT_EXPO },
              }}
              transition={SPRING_TACTILE}
              className={cn(
                "pointer-events-auto flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm shadow-[var(--vk-shadow-md)] bg-[var(--vk-bg-elevated)]",
                toast.variant === "success" && "border-[var(--vk-success)]/35 text-[var(--vk-fg)]",
                toast.variant === "error" && "border-[var(--vk-danger)]/40 text-[var(--vk-danger)]",
                toast.variant === "info" && "border-[var(--vk-border-strong)] text-[var(--vk-fg)]",
              )}
            >
              {toast.variant === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--vk-success)]" />
              ) : toast.variant === "error" ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-[var(--vk-danger)]" />
              ) : (
                <Info className="h-4 w-4 shrink-0 text-[var(--vk-accent)]" />
              )}
              <span className="flex-1 text-xs font-medium">{toast.message}</span>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss"
                className="rounded p-0.5 text-[var(--vk-fg-muted)] transition-colors duration-150 hover:text-[var(--vk-fg)] active:scale-95 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
