import React from "react";
import { Severity } from "@/lib/types";

const SEVERITY_STYLES: Record<Severity, string> = {
  Critical:
    "border-danger-border bg-danger-soft text-danger",
  High:
    "border-warning-border bg-warning-soft text-warning",
  Medium:
    "border-border-hover bg-surface-muted text-foreground",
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
    <span className="inline-flex items-center gap-1.5 rounded border border-success-border bg-success-soft px-2 py-0.5 text-xs font-medium text-success">
      <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
      Verified by exploit test
    </span>
  );
}
