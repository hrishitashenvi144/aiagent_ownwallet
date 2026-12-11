"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

interface LaunchContextValue {
  triggerLaunch: (originEl?: HTMLElement | null, targetPath?: string) => void;
  onboardingDismissed: boolean;
  dismissOnboarding: () => void;
}

const LaunchContext = createContext<LaunchContextValue>({
  triggerLaunch: () => {},
  onboardingDismissed: false,
  dismissOnboarding: () => {}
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

      setPhase("wipe-in");

      // Total ~600ms: 220ms wipe in -> 180ms wordmark + route push -> 200ms wipe out
      window.setTimeout(() => {
        setPhase("wordmark");
        router.push(targetPath);
      }, 220);

      window.setTimeout(() => {
        setPhase("wipe-out");
      }, 420);

      window.setTimeout(() => {
        setPhase("idle");
      }, 640);
    },
    [phase, router]
  );

  return (
    <LaunchContext.Provider value={{ triggerLaunch, onboardingDismissed, dismissOnboarding }}>
      {children}
      <AnimatePresence>
        {phase !== "idle" && (
          <motion.div
            key="launch-overlay"
            aria-hidden="true"
            style={{ transformOrigin: `${origin.x} ${origin.y}` }}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0.9, scale: 0.06 }}
            animate={
              phase === "wipe-out"
                ? { opacity: 0, scale: 1 }
                : { opacity: 1, scale: 1 }
            }
            exit={{ opacity: 0 }}
            transition={{
              duration: phase === "wipe-out" ? 0.2 : 0.22,
              ease: [0.22, 1, 0.36, 1]
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-background pointer-events-auto"
          >
            <motion.div
              initial={{ opacity: 0, y: prefersReduced ? 0 : 6 }}
              animate={
                phase === "wordmark"
                  ? { opacity: 1, y: 0 }
                  : { opacity: 0, y: prefersReduced ? 0 : -4 }
              }
              transition={{ duration: 0.16, ease: "easeOut" }}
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
