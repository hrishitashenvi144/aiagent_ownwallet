"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CopyableAddress } from "@/components/CopyButton";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { fetchAgentPnL } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";
import { JobPnLItem } from "@/lib/types";

export default function ReportsIndexPage() {
  const [jobs, setJobs] = useState<JobPnLItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgentPnL();
      setJobs(res.data.jobs);
      setIsMock(res.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load reports.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  return (
    <div className="space-y-6">
      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadReports} />}

      {/* Built-in sample report row */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-accent">SAMPLE REPORT</span>
            <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-xs text-muted">
              TreasuryVault.sol
            </span>
          </div>
          <p className="mt-1 text-sm text-foreground">
            Built-in demonstration report showing Critical reentrancy verified by Foundry PoC.
          </p>
        </div>

        <Link
          href="/report/sample"
          className="rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium text-foreground hover:border-border-hover"
        >
          Open sample report
        </Link>
      </div>

      {loading ? (
        <Skeleton className="h-44" />
      ) : jobs.length === 0 ? (
        <EmptyState
          title="No scan reports yet"
          description="Submit a Solidity contract to generate a ranked triage report."
          actionLabel="Start a new scan"
          actionHref="/scan"
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-muted font-mono text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3">Job ID</th>
                <th className="px-4 py-3">Tier</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Generated</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {jobs.map((job) => (
                <tr key={job.job_id} className="hover:bg-surface-muted/40">
                  <td className="px-4 py-3">
                    <CopyableAddress value={job.job_id} />
                  </td>
                  <td className="px-4 py-3 capitalize text-foreground">{job.scan_depth}</td>
                  <td className="px-4 py-3">
                    <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium capitalize text-foreground">
                      {job.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {formatRelativeTime(job.created_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/report/${encodeURIComponent(job.job_id)}`}
                      className="text-xs font-medium text-accent hover:underline"
                    >
                      View report
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
