"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CopyableAddress } from "@/components/CopyButton";
import { ErrorBanner, MockFallbackNotice } from "@/components/Skeleton";
import { WalletLimitsPanel } from "@/components/WalletLimitsPanel";
import { fetchAgentStatus } from "@/lib/api";
import { AgentStatus } from "@/lib/types";

const SAFETY_ROWS = [
  { rule: "Per-tx cap", detail: "Maximum USDC leaving AgentWallet in one execute() call", defaultVal: "5 USDC" },
  { rule: "Daily cap", detail: "Rolling 24-hour spend limit across all session-key calls", defaultVal: "25 USDC" },
  { rule: "Reserve floor", detail: "Minimum USDC balance session keys cannot drop below", defaultVal: "50 USDC" },
  { rule: "Vendor allowlist", detail: "Session keys may only call approved USDC and Escrow contracts", defaultVal: "USDC, Escrow" },
  { rule: "Session key expiry", detail: "Session key rejects transactions outside [validAfter, validUntil]", defaultVal: "7 days" }
];

export default function LimitsPage() {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMock, setIsMock] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgentStatus();
      setStatus(res.data);
      setIsMock(res.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load wallet limits.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-xs">
        <span className="text-muted">Active AgentWallet</span>
        <CopyableAddress value={status?.wallet_address} truncate={false} />
      </div>

      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadStatus} />}

      <WalletLimitsPanel status={status} loading={loading} />

      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface-muted font-mono text-xs uppercase text-muted">
            <tr>
              <th className="px-4 py-3">Guardrail</th>
              <th className="px-4 py-3">Enforcement</th>
              <th className="px-4 py-3 text-right">Default</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {SAFETY_ROWS.map((row) => (
              <tr key={row.rule}>
                <td className="px-4 py-3 font-medium text-foreground">{row.rule}</td>
                <td className="px-4 py-3 text-muted">{row.detail}</td>
                <td className="px-4 py-3 text-right font-mono text-xs text-foreground">
                  {row.defaultVal}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
