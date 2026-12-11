import React from "react";
import { CheckCircle2 } from "lucide-react";
import { Severity } from "@/lib/types";

const SEVERITY_STYLES: Record<Severity, string> = {
  Critical:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300",
  High:
    "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300",
  Medium:
    "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
  Low:
    "border-border bg-surface-muted text-muted",
  Informational:
    "border-border bg-surface text-muted"
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${SEVERITY_STYLES[severity]}`}
    >
      {severity}
    </span>
  );
}

export function VerifiedBadge({ verified }: { verified: boolean }) {
  if (!verified) {
    return (
      <span className="inline-flex items-center rounded border border-border bg-surface px-2 py-0.5 text-xs font-medium text-muted">
        Unverified
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[#99f6e4] bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-fg dark:border-[#115e59]">
      <CheckCircle2 className="h-3 w-3" />
      Verified by exploit test
    </span>
  );
}
