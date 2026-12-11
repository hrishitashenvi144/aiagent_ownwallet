"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Upload } from "lucide-react";
import { useAccount, useConnect, useWriteContract } from "wagmi";
import QuoteCard from "@/components/QuoteCard";
import { CopyableAddress } from "@/components/CopyButton";
import { ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import {
  fetchJob,
  fetchJobTrace,
  initiateX402Payment,
  requestQuote,
  submitPaidJob
} from "@/lib/api";
import { formatRawUsdc, formatRelativeTime } from "@/lib/format";
import { DEFAULT_USDC_ADDRESS, ERC20_TRANSFER_ABI } from "@/lib/wagmi";
import { JobRecord, PaymentRequiredPayload, QuoteResponse, ScanDepth } from "@/lib/types";

const SAMPLE_SOLIDITY = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TreasuryVault {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 balance = balances[msg.sender];
        require(balance > 0, "Empty balance");
        (bool ok, ) = msg.sender.call{value: balance}("");
        require(ok, "Transfer failed");
        balances[msg.sender] = 0;
    }
}`;

const FLOW_STEPS = [
  { num: 1, label: "Contract" },
  { num: 2, label: "Tier & quote" },
  { num: 3, label: "Pay & run" }
];

type TimelineStage = "Paid" | "Analyzing" | "Reviewing" | "Done";

const TIMELINE_STAGES: TimelineStage[] = ["Paid", "Analyzing", "Reviewing", "Done"];

export default function NewScanPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending: isConnecting } = useConnect();
  const { writeContractAsync, isPending: isPayingOnChain } = useWriteContract();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [sourceCode, setSourceCode] = useState(SAMPLE_SOLIDITY);
  const [fileName, setFileName] = useState<string | null>(null);
  const [depth, setDepth] = useState<ScanDepth>("standard");

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [isMock, setIsMock] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [paymentInfo, setPaymentInfo] = useState<PaymentRequiredPayload | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [activeJob, setActiveJob] = useState<JobRecord | null>(null);
  const [stageIndex, setStageIndex] = useState<number>(0);

  const loadQuote = async (selectedDepth: ScanDepth) => {
    setError(null);
    setQuoteLoading(true);
    try {
      const res = await requestQuote(sourceCode, selectedDepth);
      setQuote(res.data);
      setIsMock(res.isMock);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load quote.");
    } finally {
      setQuoteLoading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith(".sol")) {
      setError("Please select a .sol Solidity file.");
      return;
    }
    const text = await file.text();
    setSourceCode(text);
    setFileName(file.name);
    setError(null);
  };

  const handleContinueToQuote = async () => {
    if (!sourceCode.trim()) {
      setError("Paste Solidity code or upload a .sol file to continue.");
      return;
    }
    setStep(2);
    await loadQuote(depth);
  };

  const handleSelectDepth = async (nextDepth: ScanDepth) => {
    setDepth(nextDepth);
    await loadQuote(nextDepth);
  };

  const handleContinueToPay = async () => {
    setError(null);
    const customerAddr = address || "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    try {
      const res = await initiateX402Payment({
        customer_address: customerAddr,
        contract_source: sourceCode,
        scan_depth: depth
      });
      setPaymentInfo(res.data);
      setIsMock(res.isMock);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to prepare payment.");
    }
  };

  const startJobWithTx = async (txHash: string, customerAddr: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitPaidJob({
        customer_address: customerAddr,
        contract_source: sourceCode,
        scan_depth: depth,
        tx_hash: txHash
      });
      setIsMock(res.isMock);
      setActiveJob(res.data);
      setStageIndex(res.data.status === "delivered" ? 3 : 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit paid job.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePayWithWallet = async () => {
    setError(null);
    if (!isConnected || !address) {
      const connector = connectors[0];
      if (!connector) {
        setError("No browser wallet detected. Connect MetaMask or use test proof mode below.");
        return;
      }
      connect({ connector });
      return;
    }
    if (!quote) {
      setError("Quote expired or missing. Refresh quote first.");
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
      await startJobWithTx(txHash, address);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.split("\n")[0]
          : "USDC transfer was cancelled or failed."
      );
    }
  };

  const handleSimulatedPayment = async () => {
    const randomHex = Array.from({ length: 64 }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join("");
    const customerAddr = address || "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    await startJobWithTx(`0x${randomHex}`, customerAddr);
  };

  // Poll job status & trace until terminal state
  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status === "delivered" || activeJob.status === "failed") {
      setStageIndex(3);
      return;
    }

    const timer = setInterval(async () => {
      try {
        const jobRes = await fetchJob(activeJob.job_id);
        setActiveJob(jobRes.data);

        if (jobRes.data.status === "delivered") {
          setStageIndex(3);
          return;
        }
        if (jobRes.data.status === "analyzing") {
          try {
            const traceRes = await fetchJobTrace(activeJob.job_id);
            const hasVerifyOrEscrow = traceRes.data.some(
              (t) => t.state === "VERIFY" || t.tool_call === "subagent_escrow_hire"
            );
            setStageIndex(hasVerifyOrEscrow ? 2 : 1);
          } catch {
            setStageIndex(1);
          }
        }
      } catch {
        // Keep polling on transient drops
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [activeJob]);

  const resetFlow = () => {
    setActiveJob(null);
    setPaymentInfo(null);
    setStageIndex(0);
    setStep(1);
    setError(null);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">New security scan</h1>
        <p className="mt-1 text-sm text-muted">
          Submit a Solidity contract for automated pre-audit triage on Base Sepolia.
        </p>
      </div>

      {isMock && <MockFallbackNotice />}

      {/* 3-step progress indicator */}
      <nav aria-label="Scan steps" className="flex items-center gap-2 border-b border-border pb-4">
        {FLOW_STEPS.map((item, idx) => {
          const done = activeJob ? true : step > item.num;
          const current = !activeJob && step === item.num;
          return (
            <React.Fragment key={item.num}>
              <button
                type="button"
                disabled={Boolean(activeJob) || item.num > step}
                onClick={() => {
                  if (!activeJob && item.num < step) setStep(item.num as 1 | 2 | 3);
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  current
                    ? "bg-surface-muted text-foreground"
                    : done
                    ? "text-foreground hover:bg-surface-muted/60"
                    : "text-muted"
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full border text-xs tabular-nums ${
                    done
                      ? "border-[#2dd4bf] bg-[#2dd4bf] text-zinc-950"
                      : current
                      ? "border-[#2dd4bf] text-foreground"
                      : "border-border text-muted"
                  }`}
                >
                  {done ? <Check className="h-3 w-3" /> : item.num}
                </span>
                <span>{item.label}</span>
              </button>
              {idx < FLOW_STEPS.length - 1 && (
                <span className="h-px w-6 bg-border" aria-hidden="true" />
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {error && <ErrorBanner message={error} />}

      {/* Active Job Polling Timeline */}
      {activeJob ? (
        <section className="rounded-lg border border-border bg-surface p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-muted">Scan status</p>
              <h2 className="mt-1 text-lg font-semibold text-foreground">
                {activeJob.status === "delivered"
                  ? "Scan complete"
                  : activeJob.status === "failed"
                  ? "Scan stopped early"
                  : "Scan in progress"}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted">
                <CopyableAddress value={activeJob.job_id} />
                <span className="capitalize">{activeJob.scan_depth} tier</span>
                <span className="tabular-nums">{formatRawUsdc(activeJob.quote_amount)} USDC</span>
                <span>{formatRelativeTime(activeJob.created_at)}</span>
              </div>
            </div>

            {activeJob.status === "delivered" && (
              <Link
                href={`/jobs/${encodeURIComponent(activeJob.job_id)}`}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 dark:text-zinc-950"
              >
                View report
              </Link>
            )}
          </div>

          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {TIMELINE_STAGES.map((label, idx) => {
              const reached = idx <= stageIndex;
              const isCurrent = idx === stageIndex && activeJob.status !== "delivered";
              return (
                <li
                  key={label}
                  className={`rounded-lg border p-3 ${
                    reached ? "border-[#2dd4bf] bg-surface" : "border-border bg-surface-muted/40"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">{label}</span>
                    {reached && (
                      <span
                        className={`h-2 w-2 rounded-full bg-[#2dd4bf] ${
                          isCurrent ? "animate-pulse" : ""
                        }`}
                      />
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {idx < stageIndex || activeJob.status === "delivered"
                      ? "Completed"
                      : isCurrent
                      ? "Running"
                      : "Pending"}
                  </p>
                </li>
              );
            })}
          </ol>

          {activeJob.error_message && <ErrorBanner message={activeJob.error_message} />}

          <div className="flex items-center justify-between border-t border-border pt-4 text-xs">
            <CopyableAddress value={activeJob.tx_hash} />
            <button
              type="button"
              onClick={resetFlow}
              className="font-medium text-muted hover:text-foreground"
            >
              Start another scan
            </button>
          </div>
        </section>
      ) : step === 1 ? (
        /* Step 1: Paste or upload Solidity */
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="solidity-source" className="text-sm font-medium text-foreground">
              Solidity source code
            </label>

            <div className="flex items-center gap-3">
              {fileName && <span className="font-mono text-xs text-muted">{fileName}</span>}
              <input
                ref={fileInputRef}
                type="file"
                accept=".sol"
                onChange={handleFileUpload}
                className="sr-only"
                aria-label="Upload Solidity file"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-muted"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload .sol file
              </button>
            </div>
          </div>

          <textarea
            id="solidity-source"
            value={sourceCode}
            onChange={(e) => setSourceCode(e.target.value)}
            rows={14}
            spellCheck={false}
            placeholder="// Paste Solidity ^0.8.x source code here"
            className="w-full rounded-lg border border-border bg-surface p-4 font-mono text-xs text-foreground placeholder:text-muted focus:border-[#2dd4bf] focus:outline-none"
          />

          <div className="flex items-center justify-between">
            <span className="text-xs tabular-nums text-muted">
              {sourceCode.split("\n").filter((l) => l.trim()).length} lines
            </span>
            <button
              type="button"
              onClick={handleContinueToQuote}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 dark:text-zinc-950"
            >
              Get quote
            </button>
          </div>
        </section>
      ) : step === 2 ? (
        /* Step 2: Choose tier & review quote */
        <section className="space-y-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <QuoteCard
              depth="quick"
              price={10}
              timeEstimate="45 sec"
              description="Static detectors and fast sanity triage."
              selected={depth === "quick"}
              onSelect={() => handleSelectDepth("quick")}
            />
            <QuoteCard
              depth="standard"
              price={15}
              timeEstimate="2 min"
              description="Multi-detector scan plus exploit verification."
              selected={depth === "standard"}
              onSelect={() => handleSelectDepth("standard")}
            />
            <QuoteCard
              depth="deep"
              price={30}
              timeEstimate="5 min"
              description="Full scan, exploit PoC test, and second-opinion review."
              selected={depth === "deep"}
              onSelect={() => handleSelectDepth("deep")}
            />
          </div>

          <div className="rounded-lg border border-border bg-surface p-5">
            {quoteLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-6 w-48" />
              </div>
            ) : quote ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <span className="block text-xs text-muted">Quote</span>
                  <span className="mt-1 block font-mono text-xs text-foreground">
                    {quote.quote_id}
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-muted">Price</span>
                  <span className="mt-1 block text-base font-semibold tabular-nums text-foreground">
                    {quote.price_usdc.toFixed(2)} USDC
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-muted">Estimated time</span>
                  <span className="mt-1 block text-sm font-medium tabular-nums text-foreground">
                    ~{quote.estimated_time_seconds}s
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-muted"
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleContinueToPay}
              disabled={quoteLoading || !quote}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 dark:text-zinc-950"
            >
              Continue to payment
            </button>
          </div>
        </section>
      ) : (
        /* Step 3: Pay USDC & submit */
        <section className="space-y-5 rounded-lg border border-border bg-surface p-6">
          <div>
            <h2 className="text-base font-semibold text-foreground">Pay with testnet USDC</h2>
            <p className="mt-1 text-sm text-muted">
              Send Base Sepolia USDC to the agent wallet. Payment proof is verified on-chain before scanning starts.
            </p>
          </div>

          <dl className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-surface-muted/40 p-4 text-xs sm:grid-cols-3">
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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={submitting || isPayingOnChain}
              className="rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-muted"
            >
              Back
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {(!isConnected || isMock) && (
                <button
                  type="button"
                  onClick={handleSimulatedPayment}
                  disabled={submitting || isPayingOnChain}
                  className="rounded-lg border border-border bg-surface px-3.5 py-2 text-sm font-medium text-foreground hover:bg-surface-muted disabled:opacity-50"
                >
                  {submitting ? "Submitting…" : "Use mock test proof"}
                </button>
              )}

              <button
                type="button"
                onClick={handlePayWithWallet}
                disabled={submitting || isPayingOnChain || isConnecting}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 dark:text-zinc-950"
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
        </section>
      )}
    </div>
  );
}
