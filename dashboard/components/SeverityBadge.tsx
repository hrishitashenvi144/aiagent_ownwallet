import React from "react";
import { Severity } from "@/lib/types";

const SEVERITY_STYLES: Record<Severity, string> = {
  Critical:
    "border-red-500/30 bg-red-500/10 text-red-400",
  High:
    "border-amber-500/30 bg-amber-500/10 text-amber-400",
  Medium:
    "border-zinc-500/30 bg-zinc-500/10 text-foreground",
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
    <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-400">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      Verified by exploit test
    </span>
  );
}
