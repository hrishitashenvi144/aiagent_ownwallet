"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CopyableAddress } from "@/components/CopyButton";
import { FindingRow } from "@/components/FindingRow";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { fetchReport } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";
import { Report } from "@/lib/types";

export function ReportView({ jobId }: { jobId: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const isSample = jobId === "sample";

  const loadReport = useCallback(async () => {
    if (!jobId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchReport(jobId);
      setReport(res.data);
      setIsMock(res.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load report.");
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-muted">
              Pre-audit triage, not a certified audit.
            </p>
            {isSample && (
              <span className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
                Sample report
              </span>
            )}
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground">
            {report ? report.target_contract : "Security triage report"}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted">
            {!isSample && <CopyableAddress value={jobId} />}
            {report && (
              <>
                <span className="capitalize">{report.scan_depth} tier</span>
                <span>{formatRelativeTime(report.timestamp)}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/jobs"
            className="rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
          >
            All jobs
          </Link>
          <Link
            href="/scan"
            className="rounded-lg bg-accent px-3.5 py-2 text-xs font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
          >
            New scan
          </Link>
        </div>
      </div>

      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadReport} />}

      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-48" />
        </div>
      ) : report ? (
        <>
          <section aria-label="Report summary" className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="block text-xs text-muted">Risk score</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-foreground">
                {report.summary.risk_score.toFixed(0)}/100
              </span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="block text-xs text-muted">Critical</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-foreground">
                {report.summary.total_critical}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="block text-xs text-muted">High</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-foreground">
                {report.summary.total_high}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="block text-xs text-muted">Medium</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-foreground">
                {report.summary.total_medium}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="block text-xs text-muted">Low</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-foreground">
                {report.summary.total_low}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4">
              <span className="block text-xs text-muted">Verified</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-emerald-400">
                {report.summary.total_verified ?? 0}
              </span>
            </div>
          </section>

          <p className="rounded-lg border border-border bg-surface p-4 text-sm text-foreground">
            {report.triage_notes}
          </p>

          <section aria-label="Findings">
            <h2 className="mb-3 text-sm font-semibold text-foreground">
              Findings ({report.findings.length})
            </h2>

            {report.findings.length === 0 ? (
              <EmptyState
                title="No findings detected"
                description="No automated issues were flagged for this contract."
                actionLabel="Run another scan"
                actionHref="/scan"
              />
            ) : (
              <div className="overflow-hidden rounded-lg border border-border bg-surface">
                {report.findings.map((finding) => (
                  <FindingRow key={finding.id} finding={finding} />
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
