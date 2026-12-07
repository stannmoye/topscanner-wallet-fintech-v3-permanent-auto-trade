import { useEffect, useRef, useState, type ReactNode } from "react";
import { Toaster, toast as sonnerToast, type ExternalToast } from "sonner";
import { useTheme } from "@/contexts/ThemeContext";
import "./motion-feedback.css";

/**
 * Shared motion + feedback foundation for the portal enhancement programme
 * (roadmap items 17 and 18).
 *
 * This module is the single place new screens pull from so animation and
 * feedback stay consistent across the admin and customer portals, and so every
 * effect honours the visitor's `prefers-reduced-motion` setting.
 *
 * - `notify` — one toast API (built on the already-bundled `sonner`).
 * - `MotionFeedbackProvider` — mounts the themed toaster once at the app root.
 * - `Reveal` — fade/slide a block into view as it scrolls in.
 * - `AnimatedNumber` — count a financial figure up to its value.
 * - `useReducedMotion` — the reduced-motion boolean, SSR/unsupported-safe.
 */

const DEFAULT_TOAST_DURATION = 4200;

/** One toast API for both portals. Safe to call outside React (toaster is global). */
export const notify = {
  success: (message: string, options?: ExternalToast) =>
    sonnerToast.success(message, { duration: DEFAULT_TOAST_DURATION, ...options }),
  error: (message: string, options?: ExternalToast) =>
    sonnerToast.error(message, { duration: DEFAULT_TOAST_DURATION + 1600, ...options }),
  info: (message: string, options?: ExternalToast) =>
    sonnerToast.info(message, { duration: DEFAULT_TOAST_DURATION, ...options }),
  warning: (message: string, options?: ExternalToast) =>
    sonnerToast.warning(message, { duration: DEFAULT_TOAST_DURATION + 800, ...options }),
  loading: (message: string, options?: ExternalToast) => sonnerToast.loading(message, options),
  message: (message: string, options?: ExternalToast) =>
    sonnerToast.message(message, { duration: DEFAULT_TOAST_DURATION, ...options }),
  dismiss: (id?: string | number) => sonnerToast.dismiss(id),
};

/** True when the visitor asked the OS to reduce motion. Re-evaluated live. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

type RevealProps = {
  children: ReactNode;
  className?: string;
  /** Stagger delay in milliseconds, for a list of revealed blocks. */
  delayMs?: number;
  /** When false the block hides again once scrolled out. Defaults to reveal-once. */
  once?: boolean;
};

/** Fade + slide a block into view as it enters the viewport. */
export function Reveal({ children, className, delayMs = 0, once = true }: RevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const reduced = useReducedMotion();

  useEffect(() => {
    const element = ref.current;
    if (!element || reduced || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [reduced, once]);

  return (
    <div
      ref={ref}
      className={["mf-reveal", visible ? "is-visible" : "", className ?? ""].filter(Boolean).join(" ")}
      style={delayMs ? { transitionDelay: `${delayMs}ms` } : undefined}
    >
      {children}
    </div>
  );
}

type AnimatedNumberProps = {
  value: number;
  /** Format the interpolated value, e.g. money with a fixed scale. */
  format?: (value: number) => string;
  durationMs?: number;
  className?: string;
};

/** Count a figure up to `value` on change. Jumps straight to the value when motion is reduced. */
export function AnimatedNumber({ value, format, durationMs = 900, className }: AnimatedNumberProps) {
  const reduced = useReducedMotion();
  const target = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState(target);
  const fromRef = useRef(target);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const from = fromRef.current;
    if (reduced || from === target || typeof requestAnimationFrame !== "function") {
      fromRef.current = target;
      setDisplay(target);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / Math.max(1, durationMs));
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (target - from) * eased);
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        fromRef.current = target;
      }
    };
    frameRef.current = requestAnimationFrame(step);
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      fromRef.current = target;
    };
  }, [target, durationMs, reduced]);

  return <span className={className}>{format ? format(display) : display.toLocaleString()}</span>;
}

/** Mounts the themed toast surface once. Place inside `ThemeProvider`. */
export function MotionFeedbackProvider({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  const sonnerTheme = theme === "clean-light" ? "light" : "dark";
  return (
    <>
      {children}
      <Toaster
        theme={sonnerTheme}
        position="top-right"
        richColors
        closeButton
        toastOptions={{ classNames: { toast: "mf-toast" } }}
      />
    </>
  );
}
