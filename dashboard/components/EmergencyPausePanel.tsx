"use client";

import React, { useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";

interface EmergencyPausePanelProps {
  isPaused: boolean;
  onPause: () => Promise<void>;
  onUnpause: () => Promise<void>;
}

export function EmergencyPausePanel({
  isPaused,
  onPause,
  onUnpause
}: EmergencyPausePanelProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirmPause = async () => {
    setBusy(true);
    try {
      await onPause();
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleUnpauseClick = async () => {
    setBusy(true);
    try {
      await onUnpause();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {isPaused && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-border bg-warning-soft px-4 py-3"
        >
          <div>
            <p className="text-sm font-semibold text-warning">Paused</p>
            <p className="text-xs text-muted">
              Autonomous spending and new scan submissions are halted.
            </p>
          </div>
          <button
            type="button"
            onClick={handleUnpauseClick}
            disabled={busy}
            className="rounded-lg border border-warning-border bg-surface px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {busy ? "Signing…" : "Unpause"}
          </button>
        </div>
      )}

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

        {isPaused ? (
          <button
            type="button"
            onClick={handleUnpauseClick}
            disabled={busy}
            className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {busy ? "Signing…" : "Unpause"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={busy}
            className="rounded-lg border border-danger-border bg-danger-soft px-4 py-2 text-sm font-medium text-danger hover:opacity-90 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            Emergency pause
          </button>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Pause AuditAgent?"
        description="This sends an owner transaction to pause AgentWallet and rejects new scan requests until you unpause."
        confirmLabel="Confirm emergency pause"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmPause}
      />
    </>
  );
}
