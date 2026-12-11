"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Finding } from "@/lib/types";
import { SeverityBadge, VerifiedBadge } from "./SeverityBadge";

export function FindingRow({ finding }: { finding: Finding }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-surface-muted/60 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#2dd4bf]"
      >
        <div className="flex min-w-0 items-center gap-3">
          {expanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
          )}
          <SeverityBadge severity={finding.severity} />
          <span className="truncate text-sm font-medium text-foreground">{finding.title}</span>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <VerifiedBadge verified={finding.verified} />
          <span className="hidden font-mono text-xs text-muted sm:inline">
            {finding.location.file}:{finding.location.start_line}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-border bg-surface-muted/30 px-4 py-4 sm:px-11">
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div>
              <span className="block text-muted">Location</span>
              <span className="mt-0.5 block font-mono text-foreground">
                {finding.location.file} · lines {finding.location.start_line}–{finding.location.end_line}
              </span>
              {finding.location.function_name && (
                <span className="mt-0.5 block font-mono text-muted">
                  {finding.location.contract_name ? `${finding.location.contract_name}.` : ""}
                  {finding.location.function_name}
                </span>
              )}
            </div>
            <div>
              <span className="block text-muted">Detector</span>
              <span className="mt-0.5 block font-medium text-foreground">
                {finding.tool_source} · {finding.confidence} confidence
              </span>
            </div>
            <div>
              <span className="block text-muted">Proof status</span>
              <span className="mt-0.5 block font-mono text-foreground">
                {finding.verified && finding.poc_path
                  ? finding.poc_path
                  : finding.verified
                  ? "Verified exploit test passed"
                  : "No exploit test executed"}
              </span>
            </div>
          </div>

          {finding.evidence && (
            <div>
              <span className="block text-xs text-muted">Evidence</span>
              <pre className="mt-1 overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-foreground">
                {finding.evidence}
              </pre>
            </div>
          )}

          <div>
            <span className="block text-xs text-muted">Explanation</span>
            <p className="mt-1 text-sm text-foreground">{finding.explanation}</p>
          </div>

          <div>
            <span className="block text-xs text-muted">Suggested fix</span>
            <p className="mt-1 text-sm text-foreground">{finding.suggested_fix}</p>
          </div>
        </div>
      )}
    </div>
  );
}
