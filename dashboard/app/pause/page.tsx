"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CopyableAddress } from "@/components/CopyButton";
import { EmergencyPausePanel } from "@/components/EmergencyPausePanel";
import { ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import { fetchAgentStatus, pauseAgent, unpauseAgent } from "@/lib/api";
import { AgentStatus } from "@/lib/types";

export default function PausePage() {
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
      setError(err instanceof Error ? err.message : "Could not load agent status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handlePause = async () => {
    setError(null);
    try {
      await pauseAgent("owner-safety-console");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause agent.");
    }
  };

  const handleUnpause = async () => {
    setError(null);
    try {
      await unpauseAgent("owner-safety-console");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unpause agent.");
    }
  };

  return (
    <div className="space-y-6">
      {isMock && <MockFallbackNotice />}
      {error && <ErrorBanner message={error} onRetry={loadStatus} />}

      {loading ? (
        <Skeleton className="h-36" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-5 text-sm">
            <div>
              <span className="block font-mono text-[11px] uppercase text-muted">
                Current contract state
              </span>
              <span className="mt-1 block font-semibold text-foreground">
                {status?.is_paused ? "Paused — new jobs blocked" : "Active — accepting jobs"}
              </span>
            </div>
            <CopyableAddress value={status?.wallet_address} />
          </div>

          <EmergencyPausePanel
            walletAddress={status?.wallet_address}
            isPaused={Boolean(status?.is_paused)}
            isMock={isMock}
            onRefresh={loadStatus}
            onPause={handlePause}
            onUnpause={handleUnpause}
            onError={setError}
          />
        </>
      )}
    </div>
  );
}
