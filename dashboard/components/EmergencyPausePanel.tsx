"use client";

import React, { useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  useAccount,
  useChainId,
  useConnect,
  useReadContract,
  useSwitchChain,
  useWriteContract
} from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { getExplorerTxUrl, isConfiguredAddress } from "@/lib/deployments";
import {
  AGENT_WALLET_ABI,
  DEFAULT_AGENT_WALLET_ADDRESS,
  TARGET_CHAIN_ID,
  wagmiConfig
} from "@/lib/wagmi";
import { formatWalletError } from "@/lib/walletErrors";
import { CopyableAddress } from "./CopyButton";
import { ConfirmDialog } from "./ConfirmDialog";

interface EmergencyPausePanelProps {
  walletAddress?: string;
  isPaused: boolean;
  isMock?: boolean;
  onRefresh?: () => Promise<void> | void;
  onPause?: () => Promise<void>;
  onUnpause?: () => Promise<void>;
  onError?: (message: string | null) => void;
}

export function EmergencyPausePanel({
  walletAddress,
  isPaused,
  isMock = false,
  onRefresh,
  onPause,
  onUnpause,
  onError
}: EmergencyPausePanelProps) {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connectAsync, connectors, isPending: isConnecting } = useConnect();
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txStage, setTxStage] = useState<"idle" | "signing" | "pending" | "confirmed">("idle");

  const resolvedWallet = isConfiguredAddress(walletAddress)
    ? walletAddress
    : isConfiguredAddress(DEFAULT_AGENT_WALLET_ADDRESS)
    ? DEFAULT_AGENT_WALLET_ADDRESS
    : undefined;

  const {
    data: onchainOwner,
    isLoading: ownerLoading,
    isError: ownerReadError
  } = useReadContract({
    abi: AGENT_WALLET_ABI,
    address: resolvedWallet,
    functionName: "owner",
    chainId: TARGET_CHAIN_ID,
    query: {
      enabled: Boolean(resolvedWallet && !isMock)
    }
  });

  const {
    data: onchainPaused,
    refetch: refetchPaused
  } = useReadContract({
    abi: AGENT_WALLET_ABI,
    address: resolvedWallet,
    functionName: "paused",
    chainId: TARGET_CHAIN_ID,
    query: {
      enabled: Boolean(resolvedWallet && !isMock)
    }
  });

  const effectivePaused =
    !isMock && typeof onchainPaused === "boolean" ? onchainPaused : isPaused;

  const ownerAddress = typeof onchainOwner === "string" ? onchainOwner : null;
  const isOwner =
    Boolean(isConnected && address && ownerAddress) &&
    address!.toLowerCase() === ownerAddress!.toLowerCase();

  const canSignOnChain = !isMock && Boolean(resolvedWallet) && isOwner;
  const wrongNetwork = isConnected && chainId !== TARGET_CHAIN_ID;
  const controlsDisabled = busy || (!isMock && !canSignOnChain);

  const runOwnerContractTx = async (fn: "pause" | "unpause") => {
    onError?.(null);
    setBusy(true);
    setTxHash(null);

    try {
      if (isMock) {
        if (fn === "pause" && onPause) await onPause();
        if (fn === "unpause" && onUnpause) await onUnpause();
        setConfirmOpen(false);
        return;
      }

      if (!resolvedWallet || !isOwner) {
        onError?.("Only the connected AgentWallet owner can sign pause/unpause transactions.");
        return;
      }

      if (chainId !== TARGET_CHAIN_ID) {
        await switchChainAsync({ chainId: TARGET_CHAIN_ID });
      }

      setTxStage("signing");
      const hash = await writeContractAsync({
        abi: AGENT_WALLET_ABI,
        address: resolvedWallet,
        functionName: fn,
        chainId: TARGET_CHAIN_ID
      });

      setTxHash(hash);
      setTxStage("pending");
      setConfirmOpen(false);

      const receipt = await waitForTransactionReceipt(wagmiConfig, {
        hash,
        chainId: TARGET_CHAIN_ID
      });

      if (receipt.status !== "success") {
        setTxStage("idle");
        onError?.(`AgentWallet.${fn}() reverted on-chain. Check Basescan for details.`);
        return;
      }

      setTxStage("confirmed");
      await refetchPaused();
      await onRefresh?.();
    } catch (err) {
      setTxStage("idle");
      onError?.(formatWalletError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const handleConnectOwner = async () => {
    onError?.(null);
    const connector = connectors[0];
    if (!connector) {
      onError?.("No browser wallet detected. Install MetaMask to manage owner controls.");
      return;
    }
    try {
      await connectAsync({ connector });
    } catch (err) {
      onError?.(formatWalletError(err).message);
    }
  };

  return (
    <>
      {effectivePaused && (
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
          {canSignOnChain || isMock ? (
            <button
              type="button"
              onClick={() => runOwnerContractTx("unpause")}
              disabled={busy}
              className="rounded-lg border border-warning-border bg-surface px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {busy ? "Signing…" : "Unpause"}
            </button>
          ) : (
            <span className="rounded border border-warning-border bg-surface px-2.5 py-1 font-mono text-[11px] text-warning">
              Read-only
            </span>
          )}
        </div>
      )}

      <section
        aria-label="Emergency controls"
        className="space-y-4 rounded-lg border border-border bg-surface p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">Emergency pause</h2>
              {!isMock && (
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                    isOwner
                      ? "border-success-border bg-success-soft text-success"
                      : "border-border bg-surface-muted text-muted"
                  }`}
                >
                  {isOwner ? "Owner wallet verified" : "Read-only view"}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              Signed directly in MetaMask by the contract owner — no server-held owner key needed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isMock && !isConnected && (
              <button
                type="button"
                onClick={handleConnectOwner}
                disabled={isConnecting}
                className="rounded-lg border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {isConnecting ? "Connecting…" : "Connect owner wallet"}
              </button>
            )}

            {!isMock && isConnected && wrongNetwork && (
              <button
                type="button"
                onClick={() =>
                  switchChainAsync({ chainId: TARGET_CHAIN_ID }).catch((err) =>
                    onError?.(formatWalletError(err).message)
                  )
                }
                disabled={isSwitching}
                className="rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2 text-xs font-medium text-warning hover:opacity-90 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {isSwitching ? "Switching…" : "Switch to Base Sepolia"}
              </button>
            )}

            {effectivePaused ? (
              <button
                type="button"
                onClick={() => runOwnerContractTx("unpause")}
                disabled={controlsDisabled}
                className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-border-hover disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {txStage === "signing"
                  ? "Confirm in MetaMask…"
                  : txStage === "pending"
                  ? "Waiting on-chain…"
                  : "Unpause"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={controlsDisabled}
                className="rounded-lg border border-danger-border bg-danger-soft px-4 py-2 text-sm font-medium text-danger hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {txStage === "signing"
                  ? "Confirm in MetaMask…"
                  : txStage === "pending"
                  ? "Waiting on-chain…"
                  : "Emergency pause"}
              </button>
            )}
          </div>
        </div>

        {/* Owner authorization status strip */}
        {!isMock && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-muted">
              <span className="font-mono uppercase">Contract owner()</span>
              {!resolvedWallet ? (
                <span>Unconfigured AgentWallet address</span>
              ) : ownerLoading ? (
                <span>Reading on-chain owner…</span>
              ) : ownerAddress ? (
                <CopyableAddress value={ownerAddress} />
              ) : ownerReadError ? (
                <span>Unable to read owner() on Base Sepolia</span>
              ) : (
                <span>—</span>
              )}
            </div>

            {!isOwner && (
              <span className="text-muted">
                {!isConnected
                  ? "Connect the owner account to enable pause/unpause."
                  : ownerAddress
                  ? "Connected account is not the owner — switch accounts in MetaMask."
                  : "Deploy AgentWallet on Base Sepolia to verify owner()."}
              </span>
            )}
          </div>
        )}

        {txHash && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs ${
              txStage === "confirmed"
                ? "border-success-border bg-success-soft text-success"
                : "border-warning-border bg-warning-soft text-warning"
            }`}
          >
            <span>
              {txStage === "confirmed"
                ? "Transaction confirmed on Base Sepolia."
                : "Pending confirmation on Base Sepolia…"}
            </span>
            <a
              href={getExplorerTxUrl(txHash)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-accent hover:underline"
            >
              View on Basescan
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Pause AuditAgent?"
        description="Sign AgentWallet.pause() with your connected owner wallet on Base Sepolia. New scan requests will be rejected until you unpause."
        confirmLabel="Confirm emergency pause"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => runOwnerContractTx("pause")}
      />
    </>
  );
}
