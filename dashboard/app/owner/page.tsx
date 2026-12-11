"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CopyableAddress } from "@/components/CopyButton";
import { CountUp } from "@/components/CountUp";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { TraceDrawer } from "@/components/TraceDrawer";
import {
  fetchAgentPnL,
  fetchAgentStatus,
  fetchJobTrace,
  pauseAgent,
  unpauseAgent
} from "@/lib/api";
import { formatRawUsdc, formatRelativeTime, formatUsd } from "@/lib/format";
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

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);

  const loadConsole = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statusRes, pnlRes] = await Promise.all([fetchAgentStatus(), fetchAgentPnL()]);
      setStatus(statusRes.data);
      setPnl(pnlRes.data);
      setIsMock(statusRes.isMock || pnlRes.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load owner console.");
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

  const handleConfirmPause = async () => {
    setPauseBusy(true);
    setError(null);
    try {
      await pauseAgent("owner-console");
      setConfirmOpen(false);
      await loadConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause agent.");
      setConfirmOpen(false);
    } finally {
      setPauseBusy(false);
    }
  };

  const handleUnpause = async () => {
    setPauseBusy(true);
    setError(null);
    try {
      await unpauseAgent("owner-console");
      await loadConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unpause agent.");
    } finally {
      setPauseBusy(false);
    }
  };

  const walletBalanceUsdc = Number(status?.usdc_balance ?? 0) / 1_000_000;
  const dailySpentUsdc = Number(status?.daily_spent ?? 0) / 1_000_000;
  const dailyLimitUsdc = Math.max(Number(status?.daily_limit ?? 25_000_000) / 1_000_000, 1);
  const dailyPct = Math.min(100, Math.round((dailySpentUsdc / dailyLimitUsdc) * 100));

  const perTxCapRaw = status?.per_tx_cap || "5000000";
  const reserveRaw = status?.reserve_balance || "50000000";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Owner console</h1>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted">
            <span>Agent wallet:</span>
            <CopyableAddress value={status?.wallet_address} />
          </div>
        </div>
      </div>

      {/* Visible Paused status banner when active */}
      {status?.is_paused && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3"
        >
          <div>
            <p className="text-sm font-semibold text-amber-400">Paused</p>
            <p className="text-xs text-muted">
              Autonomous spending and new scan submissions are halted.
            </p>
          </div>
          <button
            type="button"
            onClick={handleUnpause}
            disabled={pauseBusy}
            className="rounded-lg border border-amber-500/40 bg-surface px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {pauseBusy ? "Signing…" : "Unpause"}
          </button>
        </div>
      )}

      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadConsole} />}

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
            <span className="block text-xs font-medium text-muted">Wallet balance</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={walletBalanceUsdc} decimals={2} suffix=" USDC" />
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block text-xs font-medium text-muted">Revenue</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={pnl?.total_revenue_usdc ?? 0} decimals={2} suffix=" USDC" />
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block text-xs font-medium text-muted">Costs</span>
            <span className="mt-2 block text-lg font-semibold text-foreground">
              <CountUp value={pnl?.total_cost_usd ?? 0} decimals={4} prefix="$" />
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface p-5">
            <span className="block text-xs font-medium text-muted">Profit</span>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-lg font-semibold text-foreground">
                <CountUp value={pnl?.total_profit_usd ?? 0} decimals={2} prefix="$" />
              </span>
              <span className="text-xs tabular-nums text-emerald-400">
                {(pnl?.profit_margin_pct ?? 0).toFixed(1)}%
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Limits panel */}
      <section
        aria-label="On-chain spending limits"
        className="rounded-lg border border-border bg-surface p-5"
      >
        <h2 className="text-sm font-semibold text-foreground">Wallet safety limits</h2>
        {loading ? (
          <Skeleton className="mt-4 h-16" />
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className="block text-xs text-muted">Per-tx cap</span>
              <span className="mt-1 block text-sm font-medium tabular-nums text-foreground">
                {formatRawUsdc(perTxCapRaw)} USDC
              </span>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Daily cap</span>
                <span className="tabular-nums text-foreground">
                  {dailySpentUsdc.toFixed(2)} / {dailyLimitUsdc.toFixed(2)} USDC
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                <div
                  className="h-full bg-accent transition-all"
                  style={{ width: `${dailyPct}%` }}
                />
              </div>
            </div>

            <div>
              <span className="block text-xs text-muted">Reserve floor</span>
              <span className="mt-1 block text-sm font-medium tabular-nums text-foreground">
                {formatRawUsdc(reserveRaw)} USDC
              </span>
            </div>

            <div>
              <span className="block text-xs text-muted">Session key expiry</span>
              <span className="mt-1 block text-sm font-medium text-foreground">
                {status?.session_key_expires_at
                  ? formatRelativeTime(status.session_key_expires_at)
                  : "7d window"}
              </span>
            </div>
          </div>
        )}
      </section>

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
              <thead className="border-b border-border bg-surface-muted text-xs font-medium text-muted">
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

      {/* Clearly separated Emergency Pause section */}
      <section
        aria-label="Emergency controls"
        className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-5"
      >
        <div>
          <h2 className="text-sm font-semibold text-foreground">Emergency pause</h2>
          <p className="mt-1 text-xs text-muted">
            Freeze on-chain session-key spending and block new job submissions immediately.
          </p>
        </div>

        {status?.is_paused ? (
          <button
            type="button"
            onClick={handleUnpause}
            disabled={pauseBusy}
            className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {pauseBusy ? "Signing…" : "Unpause"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={pauseBusy}
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            Emergency pause
          </button>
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

      <ConfirmDialog
        open={confirmOpen}
        title="Pause AuditAgent?"
        description="This sends an owner transaction to pause AgentWallet and rejects new scan requests until you unpause."
        confirmLabel="Confirm emergency pause"
        busy={pauseBusy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmPause}
      />
    </div>
  );
}
