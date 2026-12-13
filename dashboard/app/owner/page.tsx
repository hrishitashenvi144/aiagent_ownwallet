"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CopyableAddress } from "@/components/CopyButton";
import { CountUp } from "@/components/CountUp";
import { EmergencyPausePanel } from "@/components/EmergencyPausePanel";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { TraceDrawer } from "@/components/TraceDrawer";
import { WalletLimitsPanel } from "@/components/WalletLimitsPanel";
import {
  fetchAgentPnL,
  fetchAgentStatus,
  fetchJobTrace,
  pauseAgent,
  unpauseAgent
} from "@/lib/api";
import { formatUsd } from "@/lib/format";
import { AgentPnL, AgentStatus, JobPnLItem, StepTrace } from "@/lib/types";

export default function OwnerConsolePage() {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [pnl, setPnl] = useState<AgentPnL | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const [selectedJob, setSelectedJob] = useState<JobPnLItem | null>(null);
  const [traces, setTraces] = useState<StepTrace[]>([]);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const loadConsole = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statusRes, pnlRes] = await Promise.all([fetchAgentStatus(), fetchAgentPnL()]);
      setStatus(statusRes.data);
      setPnl(pnlRes.data);
      setIsMock(statusRes.isMock || pnlRes.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load owner overview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConsole();
  }, [loadConsole]);

  const loadTraceForJob = async (job: JobPnLItem) => {
    setSelectedJob(job);
    setTraceLoading(true);
    setTraceError(null);
    try {
      const res = await fetchJobTrace(job.job_id);
      setTraces(res.data);
    } catch (err) {
      setTraceError(err instanceof Error ? err.message : "Failed to load execution trace.");
    } finally {
      setTraceLoading(false);
    }
  };

  const handlePause = async () => {
    setError(null);
    try {
      await pauseAgent("owner-console");
      await loadConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause agent.");
    }
  };

  const handleUnpause = async () => {
    setError(null);
    try {
      await unpauseAgent("owner-console");
      await loadConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unpause agent.");
    }
  };

  const walletBalanceUsdc = Number(status?.usdc_balance ?? 0) / 1_000_000;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-xs">
        <span className="font-mono uppercase text-muted">Agent wallet</span>
        <CopyableAddress value={status?.wallet_address} truncate={false} />
      </div>

      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadConsole} />}

      {/* Emergency pause banner / control */}
      {!loading && (
        <EmergencyPausePanel
          walletAddress={status?.wallet_address}
          isPaused={Boolean(status?.is_paused)}
          isMock={isMock}
          onRefresh={loadConsole}
          onPause={handlePause}
          onUnpause={handleUnpause}
          onError={setError}
        />
      )}

      {/* Top row: 4 stat tiles with count-up numbers */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <section
          aria-label="Financial summary"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block font-mono text-[11px] uppercase text-muted">Wallet balance</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={walletBalanceUsdc} decimals={2} suffix=" USDC" />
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
            <span className="block font-mono text-[11px] uppercase text-muted">Profit</span>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-lg font-semibold text-foreground">
                <CountUp value={pnl?.total_profit_usd ?? 0} decimals={2} prefix="$" />
              </span>
              <span className="font-mono text-xs tabular-nums text-success">
                {(pnl?.profit_margin_pct ?? 0).toFixed(1)}%
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Limits panel */}
      <WalletLimitsPanel status={status} loading={loading} />

      {/* Jobs table */}
      <section aria-label="Jobs history">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Jobs</h2>
          <span className="text-xs text-muted">Select a row to inspect agent decision trace</span>
        </div>

        {loading ? (
          <Skeleton className="h-44" />
        ) : !pnl || pnl.jobs.length === 0 ? (
          <EmptyState
            title="No jobs recorded"
            description="Paid scan jobs and profit metrics will appear here."
            actionLabel="Start a new scan"
            actionHref="/scan"
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted font-mono text-xs uppercase text-muted">
                <tr>
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Tier</th>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-4 py-3">Cost</th>
                  <th className="px-4 py-3">Profit</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pnl.jobs.map((job) => (
                  <tr
                    key={job.job_id}
                    onClick={() => loadTraceForJob(job)}
                    className="cursor-pointer transition-colors hover:bg-surface-muted/50"
                  >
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
                    <td className="px-4 py-3 tabular-nums font-medium text-foreground">
                      {formatUsd(job.profit_usd, 2)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium capitalize text-foreground">
                        {job.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <TraceDrawer
        job={selectedJob}
        traces={traces}
        loading={traceLoading}
        error={traceError}
        onClose={() => setSelectedJob(null)}
        onRetry={() => selectedJob && loadTraceForJob(selectedJob)}
      />
    </div>
  );
}
