"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Upload, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useAccount, useConnect, useWriteContract } from "wagmi";
import { CodeEditor } from "@/components/CodeEditor";
import { CopyableAddress } from "@/components/CopyButton";
import { useLaunch } from "@/components/LaunchContext";
import QuoteCard from "@/components/QuoteCard";
import { EmptyState, ErrorBanner, MockFallbackNotice, Skeleton } from "@/components/Skeleton";
import {
  fetchAgentPnL,
  fetchJob,
  fetchJobTrace,
  initiateX402Payment,
  requestQuote,
  submitPaidJob
} from "@/lib/api";
import { formatRawUsdc, formatRelativeTime, formatUsd } from "@/lib/format";
import { TREASURY_VAULT_SAMPLE } from "@/lib/sampleData";
import { DEFAULT_USDC_ADDRESS, ERC20_TRANSFER_ABI } from "@/lib/wagmi";
import {
  JobPnLItem,
  JobRecord,
  PaymentRequiredPayload,
  QuoteResponse,
  ScanDepth
} from "@/lib/types";

const FLOW_STEPS = [
  { num: 1, label: "Contract" },
  { num: 2, label: "Tier & quote" },
  { num: 3, label: "Pay & run" }
];

const TIMELINE_STAGES = ["Paid", "Analyzing", "Reviewing", "Done"] as const;

const TIER_COMPARISON = [
  { tier: "Quick", price: "10 USDC", scope: "Static detectors & sanity checks", time: "~45s" },
  { tier: "Standard", price: "15 USDC", scope: "Multi-tool + exploit PoC verify", time: "~2m" },
  { tier: "Deep", price: "30 USDC", scope: "Full scan + PoC + peer escrow", time: "~5m" }
];

export default function ScanPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prefersReduced = useReducedMotion();
  const { onboardingDismissed, dismissOnboarding } = useLaunch();

  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending: isConnecting } = useConnect();
  const { writeContractAsync, isPending: isPayingOnChain } = useWriteContract();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [sourceCode, setSourceCode] = useState(TREASURY_VAULT_SAMPLE);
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

  const [recentJobs, setRecentJobs] = useState<JobPnLItem[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);

  const loadRecent = useCallback(async () => {
    setRecentLoading(true);
    try {
      const res = await fetchAgentPnL();
      setRecentJobs(res.data.jobs.slice(0, 6));
      if (res.isMock) setIsMock(true);
    } catch {
      setRecentJobs([]);
    } finally {
      setRecentLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRecent();
  }, [loadRecent]);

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

  const handleTryExample = () => {
    setSourceCode(TREASURY_VAULT_SAMPLE);
    setFileName("TreasuryVault.sol");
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
      loadRecent();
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
        setError("No browser wallet detected. Connect MetaMask or use mock test proof.");
        return;
      }
      connect({ connector });
      return;
    }
    if (!quote) {
      setError("Quote missing. Return to step 2 to refresh your quote.");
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
        err instanceof Error ? err.message.split("\n")[0] : "USDC transfer was cancelled or failed."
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

  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status === "delivered" || activeJob.status === "failed") {
      setStageIndex(3);
      loadRecent();
      return;
    }

    const timer = setInterval(async () => {
      try {
        const jobRes = await fetchJob(activeJob.job_id);
        setActiveJob(jobRes.data);

        if (jobRes.data.status === "delivered") {
          setStageIndex(3);
          loadRecent();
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
  }, [activeJob, loadRecent]);

  const resetFlow = () => {
    setActiveJob(null);
    setPaymentInfo(null);
    setStageIndex(0);
    setStep(1);
    setError(null);
  };

  const lineCount = sourceCode ? sourceCode.split("\n").length : 0;

  return (
    <div className="space-y-8">
      {/* Session-only dismissible onboarding banner */}
      {!onboardingDismissed && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm">
          <p className="text-foreground">
            New here? Try the example contract to see a sample report.
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleTryExample}
              className="text-xs font-medium text-accent hover:underline"
            >
              Load example
            </button>
            <Link href="/report/sample" className="text-xs font-medium text-accent hover:underline">
              Sample report
            </Link>
            <button
              type="button"
              onClick={dismissOnboarding}
              aria-label="Dismiss onboarding banner"
              className="rounded p-1 text-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {isMock && <MockFallbackNotice />}

      {/* Animated Stepper */}
      <div className="space-y-2">
        <nav aria-label="Scan steps" className="flex flex-wrap items-center gap-2">
          {FLOW_STEPS.map((item, idx) => {
            const completed = activeJob ? true : step > item.num;
            const current = !activeJob && step === item.num;
            const clickable = !activeJob && item.num < step;
            return (
              <React.Fragment key={item.num}>
                <button
                  type="button"
                  disabled={!clickable && !current}
                  onClick={() => clickable && setStep(item.num as 1 | 2 | 3)}
                  className={`inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-accent ${
                    current
                      ? "bg-surface text-foreground border border-border"
                      : completed
                      ? "text-foreground hover:bg-surface"
                      : "text-muted cursor-default"
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full border text-xs tabular-nums transition-colors ${
                      completed
                        ? "border-accent bg-accent text-white"
                        : current
                        ? "border-accent text-accent"
                        : "border-border text-muted"
                    }`}
                  >
                    {completed ? <Check className="h-3 w-3" /> : item.num}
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

        <div className="h-0.5 w-full overflow-hidden rounded-full bg-border">
          <motion.div
            className="h-full bg-accent"
            initial={false}
            animate={{ scaleX: activeJob ? 1 : step / 3 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            style={{ transformOrigin: "left center" }}
          />
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      {/* 2-Column Workspace Grid (~60% Form / ~40% Sticky Sidebar) */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left Main Form Column (7 cols ~ 58%) */}
        <div className="lg:col-span-7">
          {activeJob ? (
            <div className="space-y-6 rounded-lg border border-border bg-surface p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-muted">Scan status</p>
                  <h1 className="mt-1 text-lg font-semibold text-foreground">
                    {activeJob.status === "delivered"
                      ? "Scan complete"
                      : activeJob.status === "failed"
                      ? "Scan stopped early"
                      : "Scan in progress"}
                  </h1>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted">
                    <CopyableAddress value={activeJob.job_id} />
                    <span className="capitalize">{activeJob.scan_depth} tier</span>
                    <span className="tabular-nums">{formatRawUsdc(activeJob.quote_amount)} USDC</span>
                    <span>{formatRelativeTime(activeJob.created_at)}</span>
                  </div>
                </div>

                {activeJob.status === "delivered" && (
                  <Link
                    href={`/report/${encodeURIComponent(activeJob.job_id)}`}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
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
                        reached ? "border-accent bg-background" : "border-border bg-surface-muted/40"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-foreground">{label}</span>
                        {reached && (
                          <span
                            className={`h-2 w-2 rounded-full ${
                              isCurrent ? "bg-accent animate-pulse" : "bg-emerald-500"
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
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {step === 1 && (
                <motion.div
                  key="step-1"
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4 rounded-lg border border-border bg-surface p-5 sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h1 className="text-base font-semibold text-foreground">Contract source</h1>
                      <p className="mt-0.5 text-xs text-muted">
                        Paste Solidity ^0.8.x code or upload a single .sol file.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleTryExample}
                        className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
                      >
                        Try an example
                      </button>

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
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload .sol
                      </button>
                    </div>
                  </div>

                  <CodeEditor value={sourceCode} onChange={setSourceCode} />

                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-3 text-xs text-muted">
                      <span className="tabular-nums">{lineCount} lines</span>
                      {fileName && <span className="font-mono">{fileName}</span>}
                    </div>
                    <button
                      type="button"
                      onClick={handleContinueToQuote}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
                    >
                      Get quote
                    </button>
                  </div>
                </motion.div>
              )}

              {step === 2 && (
                <motion.div
                  key="step-2"
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-5 rounded-lg border border-border bg-surface p-5 sm:p-6"
                >
                  <div>
                    <h1 className="text-base font-semibold text-foreground">Select scan tier</h1>
                    <p className="mt-0.5 text-xs text-muted">
                      Pricing adjusts dynamically based on contract size and historical tool cost.
                    </p>
                  </div>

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
                      description="Full scan, exploit PoC, and peer escrow review."
                      selected={depth === "deep"}
                      onSelect={() => handleSelectDepth("deep")}
                    />
                  </div>

                  <div className="rounded-lg border border-border bg-background p-4">
                    {quoteLoading ? (
                      <div className="space-y-2.5">
                        <Skeleton className="h-4 w-28" />
                        <Skeleton className="h-6 w-44" />
                      </div>
                    ) : quote ? (
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <span className="block text-xs text-muted">Quote ID</span>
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

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={handleContinueToPay}
                      disabled={quoteLoading || !quote}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-accent"
                    >
                      Continue to payment
                    </button>
                  </div>
                </motion.div>
              )}

              {step === 3 && (
                <motion.div
                  key="step-3"
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-5 rounded-lg border border-border bg-surface p-5 sm:p-6"
                >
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
                      onClick={() => setStep(2)}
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
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>

        {/* Right Context-Aware Sticky Sidebar (5 cols ~ 42%) */}
        <aside className="space-y-4 lg:col-span-5 lg:sticky lg:top-20">
          {step === 2 && quote && !activeJob ? (
            <div className="rounded-lg border border-border bg-surface p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">Quote breakdown</h2>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted">Selected tier</dt>
                  <dd className="font-medium capitalize text-foreground">{quote.scan_depth}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Contract size</dt>
                  <dd className="tabular-nums text-foreground">{lineCount} lines</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Max agent spend cap (70%)</dt>
                  <dd className="tabular-nums text-foreground">
                    {(quote.price_usdc * 0.7).toFixed(2)} USDC
                  </dd>
                </div>
                <div className="flex justify-between border-t border-border pt-2">
                  <dt className="font-medium text-foreground">Total quote</dt>
                  <dd className="font-semibold tabular-nums text-foreground">
                    {quote.price_usdc.toFixed(2)} USDC
                  </dd>
                </div>
              </dl>
            </div>
          ) : step === 3 && !activeJob ? (
            <div className="rounded-lg border border-border bg-surface p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">What happens next</h2>
              <ol className="space-y-2 text-xs text-muted">
                <li>1. Transfer sends testnet USDC to the agent smart wallet.</li>
                <li>2. Backend verifies the receipt and checks replay protection.</li>
                <li>3. Agent plans tools within its 70% spend cap and logs every step.</li>
                <li>4. Ranked report opens with severity counts and exploit status.</li>
              </ol>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-surface p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">How it works</h2>
              <ol className="space-y-2 text-xs text-muted">
                <li>1. Paste Solidity code or load the TreasuryVault example.</li>
                <li>2. Pick Quick, Standard, or Deep to generate a USDC quote.</li>
                <li>3. Pay via Base Sepolia wallet (or mock test proof offline).</li>
                <li>4. Inspect findings, fixes, and agent decision traces.</li>
              </ol>
            </div>
          )}

          {/* Scan tiers comparison */}
          <div className="rounded-lg border border-border bg-surface p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Scan tiers</h2>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-muted">
                <tr>
                  <th className="pb-2 font-medium">Tier</th>
                  <th className="pb-2 font-medium">Scope</th>
                  <th className="pb-2 text-right font-medium">Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {TIER_COMPARISON.map((row) => (
                  <tr key={row.tier}>
                    <td className="py-2 font-medium text-foreground">{row.tier}</td>
                    <td className="py-2 pr-2 text-muted">{row.scope}</td>
                    <td className="py-2 text-right font-mono tabular-nums text-foreground">
                      {row.price}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Good to know */}
          <div className="rounded-lg border border-border bg-surface p-5 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Good to know</h2>
            <ul className="space-y-1.5 text-xs text-muted">
              <li>Pre-audit triage only, not a certified manual security audit.</li>
              <li>Testnet only (Base Sepolia). Testnet USDC has no real value.</li>
              <li>Code is treated as untrusted data and analyzed in an isolated no-network sandbox (full Docker pipeline planned).</li>
            </ul>
          </div>
        </aside>
      </div>

      {/* Recent scans below the workspace grid */}
      <section aria-label="Recent scans" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Recent scans</h2>
          <Link href="/jobs" className="text-xs font-medium text-accent hover:underline">
            View all jobs
          </Link>
        </div>

        {recentLoading ? (
          <Skeleton className="h-36" />
        ) : recentJobs.length === 0 ? (
          <EmptyState
            title="No scans yet"
            description="Submit a contract above to see completed scan records here."
            actionLabel="Try an example"
            onAction={handleTryExample}
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">Job ID</th>
                  <th className="px-4 py-3">Tier</th>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-4 py-3">Cost</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recentJobs.map((job) => (
                  <tr key={job.job_id} className="hover:bg-surface-muted/40">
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
                    <td className="px-4 py-3">
                      <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium capitalize text-foreground">
                        {job.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/report/${encodeURIComponent(job.job_id)}`}
                        className="text-xs font-medium text-accent hover:underline"
                      >
                        View report
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
