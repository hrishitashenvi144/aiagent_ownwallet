"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { JobPnLItem, StepTrace } from "@/lib/types";
import { formatRelativeTime, formatUsd } from "@/lib/format";
import { CopyableAddress } from "./CopyButton";
import { EmptyState, ErrorBanner, Skeleton } from "./Skeleton";

interface TraceDrawerProps {
  job: JobPnLItem | null;
  traces: StepTrace[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}

export function TraceDrawer({
  job,
  traces,
  loading,
  error,
  onClose,
  onRetry
}: TraceDrawerProps) {
  useEffect(() => {
    if (!job) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [job, onClose]);

  if (!job) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label={`Trace details for job ${job.job_id}`}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-border bg-surface"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <p className="text-xs font-medium text-muted">Decision trace</p>
            <div className="mt-1 flex items-center gap-2">
              <CopyableAddress value={job.job_id} />
              <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium capitalize text-foreground">
                {job.scan_depth}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close trace drawer"
            className="rounded-lg border border-border p-1.5 text-muted hover:border-border-hover hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3 border-b border-border bg-surface-muted px-5 py-3 text-xs">
          <div>
            <span className="block text-muted">Price</span>
            <span className="mt-0.5 block font-medium tabular-nums text-foreground">
              {job.revenue_usdc.toFixed(2)} USDC
            </span>
          </div>
          <div>
            <span className="block text-muted">Cost</span>
            <span className="mt-0.5 block font-medium tabular-nums text-foreground">
              {formatUsd(job.cost_usd, 4)}
            </span>
          </div>
          <div>
            <span className="block text-muted">Profit</span>
            <span className="mt-0.5 block font-medium tabular-nums text-foreground">
              {formatUsd(job.profit_usd, 4)}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {loading ? (
            <div className="space-y-4">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : error ? (
            <ErrorBanner message={error} onRetry={onRetry} />
          ) : traces.length === 0 ? (
            <EmptyState
              title="No trace steps recorded"
              description="This scan does not have recorded agent steps yet."
              actionLabel="View report"
              actionHref={`/report/${encodeURIComponent(job.job_id)}`}
            />
          ) : (
            <ol className="relative space-y-5 border-l border-border pl-5">
              {traces.map((step) => (
                <li key={`${step.step_number}-${step.state}`} className="relative">
                  <span
                    aria-hidden="true"
                    className={`absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full border border-surface ${
                      step.state === "VERIFY" || step.state === "COMPLETE"
                        ? "bg-accent"
                        : step.state === "TERMINATE_LIMIT_EXCEEDED"
                        ? "bg-red-500"
                        : "bg-muted"
                    }`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-border bg-surface-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground">
                        {step.state}
                      </span>
                      {step.tool_call && (
                        <span className="font-mono text-xs font-medium text-accent">
                          {step.tool_call}
                        </span>
                      )}
                    </div>
                    <span className="text-xs tabular-nums text-muted">
                      {formatUsd(step.cost_usd, 4)} · {step.latency_ms} ms
                    </span>
                  </div>

                  <p className="mt-1.5 text-sm text-foreground">{step.rationale}</p>

                  <div className="mt-1 flex items-center gap-3 text-xs text-muted">
                    {step.model_routed && <span className="font-mono">{step.model_routed}</span>}
                    <span>{formatRelativeTime(step.timestamp)}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-5 py-3">
          <span className="text-xs text-muted">{formatRelativeTime(job.created_at)}</span>
          <Link
            href={`/report/${encodeURIComponent(job.job_id)}`}
            className="text-xs font-medium text-accent hover:underline"
          >
            Open full report
          </Link>
        </div>
      </div>
    </div>
  );
}
