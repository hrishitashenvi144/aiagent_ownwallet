"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CopyableAddress } from "@/components/CopyButton";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { fetchAgentPnL, fetchJobTrace } from "@/lib/api";
import { formatRelativeTime, formatUsd } from "@/lib/format";
import { JobPnLItem, StepTrace } from "@/lib/types";

export default function TracesPage() {
  const [jobs, setJobs] = useState<JobPnLItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [traces, setTraces] = useState<StepTrace[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [loadingTrace, setLoadingTrace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const loadTracesFor = useCallback(async (jobId: string) => {
    setSelectedId(jobId);
    setLoadingTrace(true);
    setError(null);
    try {
      const res = await fetchJobTrace(jobId);
      setTraces(res.data);
      if (res.isMock) setIsMock(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load decision trace.");
    } finally {
      setLoadingTrace(false);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    setLoadingJobs(true);
    setError(null);
    try {
      const res = await fetchAgentPnL();
      setJobs(res.data.jobs);
      setIsMock(res.isMock);
      if (res.data.jobs.length > 0) {
        await loadTracesFor(res.data.jobs[0].job_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load jobs.");
    } finally {
      setLoadingJobs(false);
    }
  }, [loadTracesFor]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  return (
    <div className="space-y-6">
      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadJobs} />}

      {loadingJobs ? (
        <Skeleton className="h-56" />
      ) : jobs.length === 0 ? (
        <EmptyState
          title="No traces recorded"
          description="Run a scan to inspect the agent's PLAN -> ACT -> OBSERVE -> VERIFY timeline."
          actionLabel="Start a new scan"
          actionHref="/scan"
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Job selector list */}
          <div className="overflow-hidden rounded-lg border border-border bg-surface lg:col-span-4">
            <div className="border-b border-border bg-surface-muted px-4 py-3 font-mono text-xs uppercase text-muted">
              Select job
            </div>
            <div className="divide-y divide-border">
              {jobs.map((job) => {
                const active = job.job_id === selectedId;
                return (
                  <button
                    key={job.job_id}
                    type="button"
                    onClick={() => loadTracesFor(job.job_id)}
                    className={`flex w-full items-center justify-between px-4 py-3 text-left text-xs transition-colors hover:bg-surface-muted/60 ${
                      active ? "bg-surface-muted border-l-2 border-l-accent" : ""
                    }`}
                  >
                    <div>
                      <span className="block font-mono text-foreground">
                        {job.job_id.slice(0, 14)}…
                      </span>
                      <span className="mt-0.5 block capitalize text-muted">
                        {job.scan_depth} · {formatRelativeTime(job.created_at)}
                      </span>
                    </div>
                    <span className="tabular-nums text-muted">
                      {formatUsd(job.cost_usd, 4)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Decision timeline */}
          <div className="rounded-lg border border-border bg-surface p-5 lg:col-span-8">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-foreground">Decision timeline</span>
                {selectedId && <CopyableAddress value={selectedId} />}
              </div>
              {selectedId && (
                <Link
                  href={`/report/${encodeURIComponent(selectedId)}`}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Open report
                </Link>
              )}
            </div>

            {loadingTrace ? (
              <div className="space-y-4">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : traces.length === 0 ? (
              <p className="text-sm text-muted">No steps recorded for this job.</p>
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
                      <span className="font-mono text-xs tabular-nums text-muted">
                        {formatUsd(step.cost_usd, 4)} · {step.latency_ms} ms
                      </span>
                    </div>

                    <p className="mt-1.5 text-sm text-foreground">{step.rationale}</p>

                    <div className="mt-1 flex items-center gap-3 font-mono text-[11px] text-muted">
                      {step.model_routed && <span>{step.model_routed}</span>}
                      <span>{formatRelativeTime(step.timestamp)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
