"use client";

import React, { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useConnect, useReadContract, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CopyableAddress } from "@/components/CopyButton";
import { getExplorerTxUrl, isConfiguredAddress } from "@/lib/deployments";
import { formatRawUsdc } from "@/lib/format";
import { PaymentRequiredPayload, QuoteResponse } from "@/lib/types";
import { useWalletNetwork } from "@/lib/useWalletNetwork";
import {
  DEFAULT_AGENT_WALLET_ADDRESS,
  DEFAULT_USDC_ADDRESS,
  MOCK_USDC_ABI,
  TARGET_CHAIN_ID,
  wagmiConfig
} from "@/lib/wagmi";
import { formatWalletError } from "@/lib/walletErrors";

type TxStage = "idle" | "signing" | "pending" | "confirmed";

const TEST_MINT_AMOUNT_RAW = BigInt(100_000_000); // 100 mUSDC (6 decimals)

interface ScanPaymentStepProps {
  quote: QuoteResponse | null;
  paymentInfo: PaymentRequiredPayload | null;
  isMock: boolean;
  submitting: boolean;
  onBack: () => void;
  onSubmitTx: (txHash: string, customerAddress: string) => Promise<boolean | void>;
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
  const {
    address,
    isConnected,
    realChainId,
    chainLabel,
    wrongNetwork,
    isSwitchingChain,
    ensureBaseSepolia,
    readLiveChainId
  } = useWalletNetwork();
  const { connectAsync, connectors, isPending: isConnecting } = useConnect();
  const { writeContractAsync } = useWriteContract();

  const [payStage, setPayStage] = useState<TxStage>("idle");
  const [payTxHash, setPayTxHash] = useState<string | null>(null);
  const [jobProofFailed, setJobProofFailed] = useState(false);

  const [mintStage, setMintStage] = useState<TxStage>("idle");
  const [mintTxHash, setMintTxHash] = useState<string | null>(null);

  const lastPromptedChainRef = useRef<number | null>(null);

  const tokenAddr = (
    isConfiguredAddress(paymentInfo?.payment_token)
      ? paymentInfo!.payment_token
      : DEFAULT_USDC_ADDRESS
  ) as `0x${string}`;

  const recipientCandidate =
    paymentInfo?.payment_address || quote?.payment_recipient || DEFAULT_AGENT_WALLET_ADDRESS;
  const recipientValid = isConfiguredAddress(recipientCandidate);

  const amountRaw = BigInt(paymentInfo?.required_amount_raw || quote?.price_raw || "15000000");

  const {
    data: usdcBalance,
    isLoading: balanceLoading,
    refetch: refetchBalance
  } = useReadContract({
    abi: MOCK_USDC_ABI,
    address: tokenAddr,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: TARGET_CHAIN_ID,
    query: {
      enabled: Boolean(isConnected && address && isConfiguredAddress(tokenAddr))
    }
  });

  // Auto-prompt network switch when entering step 3 on a different chain
  useEffect(() => {
    if (!isConnected || !wrongNetwork || realChainId === undefined) {
      if (!wrongNetwork) lastPromptedChainRef.current = null;
      return;
    }
    if (lastPromptedChainRef.current === realChainId) return;
    lastPromptedChainRef.current = realChainId;
    ensureBaseSepolia().catch((err) => {
      onError(formatWalletError(err).message);
    });
  }, [isConnected, wrongNetwork, realChainId, ensureBaseSepolia, onError]);

  const handleManualSwitch = async () => {
    onError(null);
    try {
      await ensureBaseSepolia();
    } catch (err) {
      onError(formatWalletError(err).message);
    }
  };

  const ensureConnectedOnBaseSepolia = async (): Promise<`0x${string}` | null> => {
    let activeAddress = address;
    let activeChainId = (await readLiveChainId()) ?? realChainId;

    if (!isConnected || !activeAddress) {
      const connector = connectors[0];
      if (!connector) {
        onError("No browser wallet detected. Install MetaMask to pay on Base Sepolia.");
        return null;
      }
      const res = await connectAsync({ connector });
      activeAddress = res.accounts[0];
      activeChainId = res.chainId;
    }

    if (activeChainId !== TARGET_CHAIN_ID) {
      await ensureBaseSepolia();
    }

    const verifiedChainId = await readLiveChainId();
    if (verifiedChainId !== undefined && verifiedChainId !== TARGET_CHAIN_ID) {
      onError(
        `MetaMask is still on chain ${verifiedChainId}. Switch to Base Sepolia (${TARGET_CHAIN_ID}) first.`
      );
      return null;
    }

    return activeAddress ?? null;
  };

  const handleGetTestUsdc = async () => {
    onError(null);
    setMintTxHash(null);

    try {
      const activeAddress = await ensureConnectedOnBaseSepolia();
      if (!activeAddress) return;

      if (!isConfiguredAddress(tokenAddr)) {
        onError("MockUSDC address is not configured in shared/deployments/base-sepolia.json.");
        return;
      }

      setMintStage("signing");
      const hash = await writeContractAsync({
        abi: MOCK_USDC_ABI,
        address: tokenAddr,
        functionName: "mint",
        args: [activeAddress, TEST_MINT_AMOUNT_RAW],
        chainId: TARGET_CHAIN_ID
      });

      setMintTxHash(hash);
      setMintStage("pending");

      const receipt = await waitForTransactionReceipt(wagmiConfig, {
        hash,
        chainId: TARGET_CHAIN_ID
      });

      if (receipt.status !== "success") {
        setMintStage("idle");
        onError("MockUSDC mint transaction reverted on-chain. Check Basescan for details.");
        return;
      }

      setMintStage("confirmed");
      await refetchBalance();
    } catch (err) {
      setMintStage("idle");
      const formatted = formatWalletError(err);
      if (
        formatted.kind === "unknown" &&
        tokenAddr.toLowerCase() === "0x036cbd53842c5426634e7929541ec2318f3dcf7e"
      ) {
        onError(
          "This token is Circle Base Sepolia USDC (not MockUSDC) and does not expose mint(). Deploy MockUSDC or use Circle's testnet faucet."
        );
        return;
      }
      onError(formatted.message);
    }
  };

  const submitConfirmedTxProof = async (hash: string, payer: string) => {
    setJobProofFailed(false);
    const ok = await onSubmitTx(hash, payer);
    if (ok === false) {
      setJobProofFailed(true);
    }
  };

  const handlePayWithWallet = async () => {
    onError(null);
    setJobProofFailed(false);

    if (!quote) {
      onError("Quote missing. Return to step 2 to refresh your quote.");
      return;
    }

    try {
      const activeAddress = await ensureConnectedOnBaseSepolia();
      if (!activeAddress) return;

      if (!recipientValid) {
        onError(
          "Agent wallet recipient is not configured (zero address). Configure shared/deployments/base-sepolia.json or AGENT_WALLET_ADDRESS."
        );
        return;
      }

      const freshBal = await refetchBalance();
      const latestBalance = freshBal.data ?? usdcBalance;
      if (typeof latestBalance === "bigint" && latestBalance < amountRaw) {
        onError(
          `Insufficient test USDC (${formatRawUsdc(latestBalance.toString())} mUSDC available, ${formatRawUsdc(amountRaw.toString())} mUSDC required). Click 'Get test USDC' first.`
        );
        return;
      }

      setPayTxHash(null);
      setPayStage("signing");

      const hash = await writeContractAsync({
        abi: MOCK_USDC_ABI,
        address: tokenAddr,
        functionName: "transfer",
        args: [recipientCandidate as `0x${string}`, amountRaw],
        chainId: TARGET_CHAIN_ID
      });

      setPayTxHash(hash);
      setPayStage("pending");

      const receipt = await waitForTransactionReceipt(wagmiConfig, {
        hash,
        chainId: TARGET_CHAIN_ID
      });

      if (receipt.status !== "success") {
        setPayStage("idle");
        onError("USDC transfer reverted on Base Sepolia. Check the transaction on Basescan.");
        return;
      }

      setPayStage("confirmed");
      await refetchBalance();
      await submitConfirmedTxProof(hash, activeAddress);
    } catch (err) {
      setPayStage("idle");
      onError(formatWalletError(err).message);
    }
  };

  const handleSimulatedPayment = async () => {
    const randomHex = Array.from({ length: 64 }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join("");
    const customerAddr = address || "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    await onSubmitTx(`0x${randomHex}`, customerAddr);
  };

  const busy =
    submitting ||
    isConnecting ||
    isSwitchingChain ||
    payStage === "signing" ||
    payStage === "pending" ||
    mintStage === "signing" ||
    mintStage === "pending";

  const hasEnoughUsdc = typeof usdcBalance === "bigint" ? usdcBalance >= amountRaw : true;

  return (
    <div className="space-y-5 rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-foreground">Pay with testnet USDC</h1>
          <p className="mt-0.5 text-xs text-muted">
            Transfer Base Sepolia USDC to the agent wallet. Once confirmed on-chain, the tx hash is
            sent to POST /jobs as X-Payment-Proof.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGetTestUsdc}
          disabled={busy || wrongNetwork}
          className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-border-hover hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
        >
          {mintStage === "signing"
            ? "Confirm mint…"
            : mintStage === "pending"
            ? "Minting mUSDC…"
            : "Get test USDC"}
        </button>
      </div>

      {wrongNetwork && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-xs"
        >
          <div>
            <p className="font-medium text-warning">
              Wrong network: wallet is on {chainLabel}
            </p>
            <p className="mt-0.5 text-muted">
              Pay and Get test USDC are disabled until your wallet switches to Base Sepolia (
              {TARGET_CHAIN_ID}).
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualSwitch}
            disabled={isSwitchingChain}
            className="rounded-lg border border-warning-border bg-surface px-3 py-1.5 font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {isSwitchingChain ? "Switching…" : "Switch to Base Sepolia"}
          </button>
        </div>
      )}

      <dl className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-background p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted">Amount due</dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">
            {(paymentInfo?.required_amount_usdc ?? quote?.price_usdc ?? 15).toFixed(2)} USDC
          </dd>
        </div>
        <div>
          <dt className="text-muted">Recipient wallet</dt>
          <dd className="mt-1">
            {recipientValid ? (
              <CopyableAddress value={recipientCandidate} />
            ) : (
              <span className="font-mono text-warning">Unconfigured (0x000…)</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Connected wallet</dt>
          <dd className="mt-1">
            {isConnected && address ? (
              <div className="flex flex-col gap-0.5">
                <CopyableAddress value={address} />
                <span
                  className={`font-mono text-[11px] ${
                    wrongNetwork ? "text-warning" : "text-success"
                  }`}
                >
                  {chainLabel}
                </span>
              </div>
            ) : (
              <span className="text-muted">Not connected</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Your mUSDC balance</dt>
          <dd
            className={`mt-1 text-sm font-semibold tabular-nums ${
              !isConnected
                ? "text-muted"
                : hasEnoughUsdc
                ? "text-foreground"
                : "text-warning"
            }`}
          >
            {!isConnected
              ? "—"
              : balanceLoading
              ? "Checking…"
              : typeof usdcBalance === "bigint"
              ? `${formatRawUsdc(usdcBalance.toString())} USDC`
              : "0.00 USDC"}
          </dd>
        </div>
      </dl>

      {isConnected && !wrongNetwork && !balanceLoading && !hasEnoughUsdc && (
        <p className="text-xs text-warning">
          Balance is below the required {(Number(amountRaw) / 1_000_000).toFixed(2)} USDC quote.
          Click &ldquo;Get test USDC&rdquo; above to mint 100 mUSDC to your connected wallet.
        </p>
      )}

      {/* Mint status */}
      {mintTxHash && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            mintStage === "confirmed"
              ? "border-success-border bg-success-soft text-success"
              : "border-border bg-background text-foreground"
          }`}
        >
          <span>
            {mintStage === "confirmed"
              ? "Minted 100.00 test USDC to your wallet."
              : "Mint transaction submitted — waiting for Base Sepolia confirmation…"}
          </span>
          <a
            href={getExplorerTxUrl(mintTxHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-accent hover:underline"
          >
            View on Basescan
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {/* Payment tx pending / confirmed state */}
      {payTxHash && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
            payStage === "confirmed"
              ? "border-success-border bg-success-soft"
              : "border-warning-border bg-warning-soft"
          }`}
        >
          <div>
            <p
              className={`font-medium ${
                payStage === "confirmed" ? "text-success" : "text-warning"
              }`}
            >
              {payStage === "confirmed"
                ? "Payment confirmed on Base Sepolia"
                : "Payment pending confirmation…"}
            </p>
            <div className="mt-1 flex items-center gap-2 text-muted">
              <CopyableAddress value={payTxHash} />
              {submitting && <span>Sending X-Payment-Proof to agent…</span>}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <a
              href={getExplorerTxUrl(payTxHash)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono font-medium text-accent hover:underline"
            >
              Basescan
              <ExternalLink className="h-3 w-3" />
            </a>

            {jobProofFailed && address && (
              <button
                type="button"
                onClick={() => submitConfirmedTxProof(payTxHash, address)}
                disabled={submitting}
                className="rounded-lg border border-border bg-surface px-2.5 py-1 font-medium text-foreground hover:border-border-hover disabled:opacity-50"
              >
                Retry job submit
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={onBack}
          disabled={busy}
          className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-border-hover disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
        >
          Back
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {isMock && (
            <button
              type="button"
              onClick={handleSimulatedPayment}
              disabled={busy}
              className="rounded-lg border border-border bg-background px-3.5 py-2 text-sm font-medium text-foreground hover:border-border-hover disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {submitting ? "Submitting…" : "Use mock test proof"}
            </button>
          )}

          {wrongNetwork && (
            <button
              type="button"
              onClick={handleManualSwitch}
              disabled={isSwitchingChain}
              className="rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2 text-sm font-medium text-warning hover:opacity-90 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {isSwitchingChain ? "Switching…" : "Switch to Base Sepolia"}
            </button>
          )}

          <button
            type="button"
            onClick={handlePayWithWallet}
            disabled={busy || wrongNetwork}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {isConnecting
              ? "Connecting wallet…"
              : isSwitchingChain
              ? "Switching network…"
              : !isConnected
              ? "Connect MetaMask"
              : payStage === "signing"
              ? "Confirm in MetaMask…"
              : payStage === "pending"
              ? "Waiting for confirmation…"
              : submitting
              ? "Verifying X-Payment-Proof…"
              : "Pay USDC & start scan"}
          </button>
        </div>
      </div>
    </div>
  );
}
