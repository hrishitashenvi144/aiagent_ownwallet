"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CopyableAddress } from "@/components/CopyButton";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { fetchAgentPnL } from "@/lib/api";
import { formatRelativeTime, formatUsd } from "@/lib/format";
import { JobPnLItem } from "@/lib/types";

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobPnLItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgentPnL();
      setJobs(res.data.jobs);
      setIsMock(res.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load jobs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Jobs</h1>
          <p className="mt-1 text-sm text-muted">Completed contract scans and triage reports.</p>
        </div>
        <Link
          href="/scan"
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
        >
          New scan
        </Link>
      </div>

      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadJobs} />}

      {loading ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : jobs.length === 0 ? (
        <EmptyState
          title="No scans yet"
          description="Submit a Solidity contract to run your first security triage."
          actionLabel="Start a new scan"
          actionHref="/scan"
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-muted text-xs font-medium text-muted">
              <tr>
                <th className="px-4 py-3">Job ID</th>
                <th className="px-4 py-3">Tier</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Cost</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Submitted</th>
                <th className="px-4 py-3 text-right">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {jobs.map((job) => (
                <tr key={job.job_id} className="hover:bg-surface-muted/40">
                  <td className="px-4 py-3">
                    <CopyableAddress value={job.job_id} />
                  </td>
                  <td className="px-4 py-3 capitalize text-foreground">{job.scan_depth}</td>
                  <td className="px-4 py-3 tabular-nums text-foreground">
                    {job.revenue_usdc.toFixed(2)} USDC
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted">
                    {formatUsd(job.cost_usd, 4)}
                  </td>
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
