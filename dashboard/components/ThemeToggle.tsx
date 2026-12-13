"use client";

import React from "react";
import { Moon, Sun } from "lucide-react";
import { useLaunch } from "./LaunchContext";

export function ThemeToggle() {
  const { theme, toggleTheme } = useLaunch();
  const isLight = theme === "light";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
      aria-pressed={isLight}
      title={isLight ? "Switch to dark mode" : "Switch to light mode"}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-foreground transition-colors hover:border-border-hover hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-accent"
    >
      {isLight ? (
        <Moon className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Sun className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  );
}
