"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CopyableAddress } from "@/components/CopyButton";
import { CountUp } from "@/components/CountUp";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { TraceDrawer } from "@/components/TraceDrawer";
import { fetchAgentPnL, fetchJobTrace } from "@/lib/api";
import { formatRelativeTime, formatUsd } from "@/lib/format";
import { AgentPnL, JobPnLItem, StepTrace } from "@/lib/types";

export default function LedgerPage() {
  const [pnl, setPnl] = useState<AgentPnL | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const [selectedJob, setSelectedJob] = useState<JobPnLItem | null>(null);
  const [traces, setTraces] = useState<StepTrace[]>([]);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgentPnL();
      setPnl(res.data);
      setIsMock(res.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load ledger.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const openJobTrace = async (job: JobPnLItem) => {
    setSelectedJob(job);
    setTraceLoading(true);
    setTraceError(null);
    try {
      const res = await fetchJobTrace(job.job_id);
      setTraces(res.data);
    } catch (err) {
      setTraceError(err instanceof Error ? err.message : "Failed to load trace.");
    } finally {
      setTraceLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadLedger} />}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block font-mono text-[11px] uppercase text-muted">Total jobs</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={pnl?.total_jobs ?? 0} decimals={0} />
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block font-mono text-[11px] uppercase text-muted">Revenue</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={pnl?.total_revenue_usdc ?? 0} decimals={2} suffix=" USDC" />
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block font-mono text-[11px] uppercase text-muted">Costs</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={pnl?.total_cost_usd ?? 0} decimals={4} prefix="$" />
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block font-mono text-[11px] uppercase text-muted">Net profit</span>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-lg font-semibold text-foreground">
                <CountUp value={pnl?.total_profit_usd ?? 0} decimals={2} prefix="$" />
              </span>
              <span className="font-mono text-xs tabular-nums text-emerald-400">
                {(pnl?.profit_margin_pct ?? 0).toFixed(1)}%
              </span>
            </div>
          </div>
        </section>
      )}

      {loading ? (
        <Skeleton className="h-56" />
      ) : !pnl || pnl.jobs.length === 0 ? (
        <EmptyState
          title="No ledger entries yet"
          description="Revenue, tool costs, and profit per job are recorded here after each paid scan."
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
                <th className="px-4 py-3">Revenue</th>
                <th className="px-4 py-3">Cost</th>
                <th className="px-4 py-3">Profit</th>
                <th className="px-4 py-3">Margin</th>
                <th className="px-4 py-3">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pnl.jobs.map((job) => {
                const margin =
                  job.revenue_usdc > 0
                    ? ((job.profit_usd / job.revenue_usdc) * 100).toFixed(1)
                    : "0.0";
                return (
                  <tr
                    key={job.job_id}
                    onClick={() => openJobTrace(job)}
                    className="cursor-pointer transition-colors hover:bg-surface-muted/50"
                  >
                    <td className="px-4 py-3">
                      <CopyableAddress value={job.job_id} />
                    </td>
                    <td className="px-4 py-3 capitalize text-foreground">{job.scan_depth}</td>
                    <td className="px-4 py-3 tabular-nums text-emerald-400">
                      +{job.revenue_usdc.toFixed(2)} USDC
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted">
                      -{formatUsd(job.cost_usd, 4)}
                    </td>
                    <td className="px-4 py-3 tabular-nums font-medium text-foreground">
                      {formatUsd(job.profit_usd, 2)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-muted">
                      {margin}%
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {formatRelativeTime(job.created_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <TraceDrawer
        job={selectedJob}
        traces={traces}
        loading={traceLoading}
        error={traceError}
        onClose={() => setSelectedJob(null)}
        onRetry={() => selectedJob && openJobTrace(selectedJob)}
      />
    </div>
  );
}
