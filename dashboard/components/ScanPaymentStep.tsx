"use client";

import React from "react";
import { useAccount, useConnect, useWriteContract } from "wagmi";
import { CopyableAddress } from "@/components/CopyButton";
import { DEFAULT_USDC_ADDRESS, ERC20_TRANSFER_ABI } from "@/lib/wagmi";
import { PaymentRequiredPayload, QuoteResponse } from "@/lib/types";

interface ScanPaymentStepProps {
  quote: QuoteResponse | null;
  paymentInfo: PaymentRequiredPayload | null;
  isMock: boolean;
  submitting: boolean;
  onBack: () => void;
  onSubmitTx: (txHash: string, customerAddress: string) => Promise<void>;
  onError: (message: string | null) => void;
}

export function ScanPaymentStep({
  quote,
  paymentInfo,
  isMock,
  submitting,
  onBack,
  onSubmitTx,
  onError
}: ScanPaymentStepProps) {
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending: isConnecting } = useConnect();
  const { writeContractAsync, isPending: isPayingOnChain } = useWriteContract();

  const handlePayWithWallet = async () => {
    onError(null);
    if (!isConnected || !address) {
      const connector = connectors[0];
      if (!connector) {
        onError("No browser wallet detected. Connect MetaMask or use mock test proof.");
        return;
      }
      connect({ connector });
      return;
    }
    if (!quote) {
      onError("Quote missing. Return to step 2 to refresh your quote.");
      return;
    }

    const tokenAddr = (paymentInfo?.payment_token || DEFAULT_USDC_ADDRESS) as `0x${string}`;
    const recipientAddr = (paymentInfo?.payment_address || quote.payment_recipient) as `0x${string}`;
    const amountRaw = BigInt(paymentInfo?.required_amount_raw || quote.price_raw);

    try {
      const txHash = await writeContractAsync({
        abi: ERC20_TRANSFER_ABI,
        address: tokenAddr,
        functionName: "transfer",
        args: [recipientAddr, amountRaw]
      });
      await onSubmitTx(txHash, address);
    } catch (err) {
      onError(
        err instanceof Error ? err.message.split("\n")[0] : "USDC transfer was cancelled or failed."
      );
    }
  };

  const handleSimulatedPayment = async () => {
    const randomHex = Array.from({ length: 64 }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join("");
    const customerAddr = address || "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    await onSubmitTx(`0x${randomHex}`, customerAddr);
  };

  return (
    <div className="space-y-5 rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div>
        <h1 className="text-base font-semibold text-foreground">Pay with testnet USDC</h1>
        <p className="mt-0.5 text-xs text-muted">
          Send Base Sepolia USDC to the agent wallet. Payment proof is checked on-chain before running.
        </p>
      </div>

      <dl className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-background p-4 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-muted">Amount due</dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {(paymentInfo?.required_amount_usdc ?? quote?.price_usdc ?? 15).toFixed(2)} USDC
          </dd>
        </div>
        <div>
          <dt className="text-muted">Recipient wallet</dt>
          <dd className="mt-1">
            <CopyableAddress
              value={paymentInfo?.payment_address || quote?.payment_recipient}
            />
          </dd>
        </div>
        <div>
          <dt className="text-muted">Connected wallet</dt>
          <dd className="mt-1">
            {isConnected && address ? (
              <CopyableAddress value={address} />
            ) : (
              <span className="text-muted">Not connected</span>
            )}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={onBack}
          disabled={submitting || isPayingOnChain}
          className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
        >
          Back
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {(!isConnected || isMock) && (
            <button
              type="button"
              onClick={handleSimulatedPayment}
              disabled={submitting || isPayingOnChain}
              className="rounded-lg border border-border bg-background px-3.5 py-2 text-sm font-medium text-foreground hover:border-border-hover disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {submitting ? "Submitting…" : "Use mock test proof"}
            </button>
          )}

          <button
            type="button"
            onClick={handlePayWithWallet}
            disabled={submitting || isPayingOnChain || isConnecting}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {isPayingOnChain
              ? "Confirm in wallet…"
              : submitting
              ? "Verifying payment…"
              : isConnected
              ? "Pay USDC & start scan"
              : "Connect wallet"}
          </button>
        </div>
      </div>
    </div>
  );
}
