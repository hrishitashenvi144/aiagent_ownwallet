import React from "react";
import { formatRawUsdc, formatRelativeTime } from "@/lib/format";
import { AgentStatus } from "@/lib/types";
import { Skeleton } from "./Skeleton";

export function WalletLimitsPanel({
  status,
  loading
}: {
  status: AgentStatus | null;
  loading: boolean;
}) {
  const dailySpentUsdc = Number(status?.daily_spent ?? 0) / 1_000_000;
  const dailyLimitUsdc = Math.max(Number(status?.daily_limit ?? 25_000_000) / 1_000_000, 1);
  const dailyPct = Math.min(100, Math.round((dailySpentUsdc / dailyLimitUsdc) * 100));

  const perTxCapRaw = status?.per_tx_cap || "5000000";
  const reserveRaw = status?.reserve_balance || "50000000";

  return (
    <section
      aria-label="On-chain spending limits"
      className="rounded-lg border border-border bg-surface p-5"
    >
      <div className="flex items-center justify-between border-b border-border pb-3">
        <h2 className="text-sm font-semibold text-foreground">Wallet safety limits</h2>
        <span className="font-mono text-[11px] text-muted">Enforced by AgentWallet</span>
      </div>

      {loading ? (
        <Skeleton className="mt-4 h-16" />
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="block font-mono text-[11px] uppercase text-muted">Per-tx cap</span>
            <span className="mt-1 block text-sm font-medium tabular-nums text-foreground">
              {formatRawUsdc(perTxCapRaw)} USDC
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono text-[11px] uppercase text-muted">Daily cap</span>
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
            <span className="block font-mono text-[11px] uppercase text-muted">Reserve floor</span>
            <span className="mt-1 block text-sm font-medium tabular-nums text-foreground">
              {formatRawUsdc(reserveRaw)} USDC
            </span>
          </div>

          <div>
            <span className="block font-mono text-[11px] uppercase text-muted">
              Session key expiry
            </span>
            <span className="mt-1 block text-sm font-medium text-foreground">
              {status?.session_key_expires_at
                ? formatRelativeTime(status.session_key_expires_at)
                : "7d window"}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
