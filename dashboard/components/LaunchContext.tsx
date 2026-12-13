"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

const PREFETCH_ROUTES = [
  "/scan",
  "/jobs",
  "/reports",
  "/owner",
  "/ledger",
  "/traces",
  "/limits",
  "/pause"
];

export type ThemeMode = "dark" | "light";

interface LaunchContextValue {
  triggerLaunch: (originEl?: HTMLElement | null, targetPath?: string) => void;
  prefetchScan: () => void;
  onboardingDismissed: boolean;
  dismissOnboarding: () => void;
  sidebarOverride: boolean | null;
  setSidebarOverride: (collapsed: boolean) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
}

const LaunchContext = createContext<LaunchContextValue>({
  triggerLaunch: () => {},
  prefetchScan: () => {},
  onboardingDismissed: false,
  dismissOnboarding: () => {},
  sidebarOverride: null,
  setSidebarOverride: () => {},
  theme: "dark",
  toggleTheme: () => {}
});

export function useLaunch() {
  return useContext(LaunchContext);
}

type Phase = "idle" | "wipe-in" | "wordmark" | "wipe-out";

export function LaunchProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const prefersReduced = useReducedMotion();

  const [phase, setPhase] = useState<Phase>("idle");
  const [origin, setOrigin] = useState<{ x: string; y: string }>({ x: "50%", y: "50%" });
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [sidebarOverride, setSidebarOverrideState] = useState<boolean | null>(null);
  const [systemTheme, setSystemTheme] = useState<ThemeMode>("dark");
  const [themeOverride, setThemeOverride] = useState<ThemeMode | null>(null);

  const theme: ThemeMode = themeOverride ?? systemTheme;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const sync = () => setSystemTheme(mq.matches ? "light" : "dark");
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setThemeOverride((prev) => {
      const current = prev ?? systemTheme;
      return current === "dark" ? "light" : "dark";
    });
  }, [systemTheme]);

  const setSidebarOverride = useCallback((collapsed: boolean) => {
    setSidebarOverrideState(collapsed);
  }, []);

  const prefetchScan = useCallback(() => {
    router.prefetch("/scan");
  }, [router]);

  // Prefetch /scan and core sidebar routes once idle after initial mount
  useEffect(() => {
    PREFETCH_ROUTES.forEach((route) => {
      router.prefetch(route);
    });
  }, [router]);

  const dismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
  }, []);

  const triggerLaunch = useCallback(
    (originEl?: HTMLElement | null, targetPath = "/scan") => {
      if (phase !== "idle") return;

      if (originEl && typeof window !== "undefined") {
        const rect = originEl.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        setOrigin({ x: `${cx}px`, y: `${cy}px` });
      } else {
        setOrigin({ x: "50%", y: "50%" });
      }

      // Start route navigation immediately in parallel with the wipe overlay (~380ms total)
      router.push(targetPath);
      setPhase("wipe-in");

      window.setTimeout(() => {
        setPhase("wordmark");
      }, 130);

      window.setTimeout(() => {
        setPhase("wipe-out");
      }, 240);

      window.setTimeout(() => {
        setPhase("idle");
      }, 390);
    },
    [phase, router]
  );

  return (
    <LaunchContext.Provider
      value={{
        triggerLaunch,
        prefetchScan,
        onboardingDismissed,
        dismissOnboarding,
        sidebarOverride,
        setSidebarOverride,
        theme,
        toggleTheme
      }}
    >
      {children}
      <AnimatePresence>
        {phase !== "idle" && (
          <motion.div
            key="launch-overlay"
            aria-hidden="true"
            style={{ transformOrigin: `${origin.x} ${origin.y}` }}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0.92, scale: 0.08 }}
            animate={
              phase === "wipe-out"
                ? { opacity: 0, scale: 1 }
                : { opacity: 1, scale: 1 }
            }
            exit={{ opacity: 0 }}
            transition={{
              duration: phase === "wipe-out" ? 0.14 : 0.14,
              ease: [0.22, 1, 0.36, 1]
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-background pointer-events-none"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: phase === "wordmark" ? 1 : 0 }}
              transition={{ duration: 0.1, ease: "easeOut" }}
              className="flex items-center gap-2.5 select-none"
            >
              <span className="h-2.5 w-2.5 rounded-sm bg-accent" />
              <span className="text-lg font-semibold tracking-tight text-foreground">
                AuditAgent
              </span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </LaunchContext.Provider>
  );
}
