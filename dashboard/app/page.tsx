"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { ArchitectureDiagram } from "@/components/ArchitectureDiagram";
import { useLaunch } from "@/components/LaunchContext";
import { LedgerFeed } from "@/components/LedgerFeed";
import { SeverityBadge, VerifiedBadge } from "@/components/SeverityBadge";
import { TREASURY_VAULT_SAMPLE } from "@/lib/sampleData";

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "Paste Solidity",
    detail: "Paste contract source or upload a .sol file in the scan workspace."
  },
  {
    step: "02",
    title: "Quote and pay",
    detail: "Review the USDC price and pay on Base Sepolia using HTTP 402."
  },
  {
    step: "03",
    title: "Sandboxed loop",
    detail: "Agent plans tools inside its 70% spend cap and logs every step."
  },
  {
    step: "04",
    title: "Ranked report",
    detail: "Inspect severity counts, locations, suggested fixes, and exploit proofs."
  }
];

const SAFETY_RULES = [
  {
    rule: "Per-tx cap",
    description: "Maximum USDC leaving the wallet in a single execute() call.",
    value: "5 USDC"
  },
  {
    rule: "Daily cap",
    description: "Rolling 24-hour spending limit across all session-key transactions.",
    value: "25 USDC"
  },
  {
    rule: "Reserve floor",
    description: "Minimum USDC balance session keys can never spend below.",
    value: "50 USDC"
  },
  {
    rule: "Vendor allowlist",
    description: "Session keys can only call contracts explicitly approved by the owner.",
    value: "USDC, Escrow"
  },
  {
    rule: "Expiring session keys",
    description: "Agent signing key works only inside its active validity window.",
    value: "7 days"
  },
  {
    rule: "Owner pause",
    description: "Emergency kill-switch that freezes all execute() calls immediately.",
    value: "Owner only"
  }
];

const FAQ_ITEMS = [
  {
    q: "Why does the agent have a blockchain wallet?",
    a: "It demonstrates an autonomous service with enforced on-chain budgets. The agent collects testnet USDC payments, locks bounties in Escrow for peer reviews, and cannot overspend its contract limits."
  },
  {
    q: "Is this a replacement for a manual security audit?",
    a: "No. AuditAgent is strictly for pre-audit triage before you schedule a manual review. Automated checks catch common patterns, not protocol-wide business logic flaws."
  },
  {
    q: "How much does a scan cost?",
    a: "Baseline quotes are 10 USDC for Quick, 15 USDC for Standard, and 30 USDC for Deep on testnet, adjusted for contract size and historical tool cost."
  },
  {
    q: "Is my code kept private?",
    a: "Submitted code is stored locally in the agent SQLite database for that job and wrapped as untrusted data in prompts. Full Docker sandbox execution for Slither and Aderyn is marked soon."
  },
  {
    q: "What is Base Sepolia testnet?",
    a: "Base Sepolia is a test network that mirrors Base without real money. Testnet USDC has zero financial value and is used only for testing and coursework."
  }
];

export default function LandingPage() {
  const { triggerLaunch } = useLaunch();
  const prefersReduced = useReducedMotion();
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const sampleLines = TREASURY_VAULT_SAMPLE.split("\n");

  const sectionMotion = (delay = 0) => ({
    initial: prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.12 },
    transition: { duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] as const }
  });

  return (
    <div className="relative w-full overflow-x-hidden">
      {/* Subtle 12-column vertical hairlines spanning full viewport height */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 grid grid-cols-4 px-5 opacity-40 lg:grid-cols-12 lg:px-10"
      >
        {Array.from({ length: 12 }).map((_, i) => (
          <div
            key={i}
            className={`h-full border-l border-border/40 ${i === 11 ? "border-r" : ""} ${
              i >= 4 ? "hidden lg:block" : ""
            }`}
          />
        ))}
      </div>

      {/* 1. Split Hero + Connected Code/Report Preview */}
      <section className="relative z-10 w-full border-b border-border px-5 py-12 lg:px-10 lg:py-16">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          {/* Left ~45%: Left-aligned hero */}
          <div className="lg:col-span-5 space-y-5">
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.35 }}
              className="font-mono text-xs uppercase tracking-wider text-muted"
            >
              AGENT-RUN SECURITY TRIAGE · BASE SEPOLIA TESTNET
            </motion.p>

            <motion.h1
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
              className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl lg:text-[44px] lg:leading-[1.1]"
            >
              Smart contract triage by an agent that keeps its own books.
            </motion.h1>

            <motion.p
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
              className="max-w-xl text-base text-muted"
            >
              Paste Solidity, pay in testnet USDC, get a ranked report with proof. The agent&apos;s
              wallet has limits enforced on-chain.
            </motion.p>

            <motion.div
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-wrap items-center gap-5 pt-1"
            >
              <button
                type="button"
                onClick={(e) => triggerLaunch(e.currentTarget, "/scan")}
                className="rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
              >
                Let&apos;s go
              </button>

              <Link
                href="/report/sample"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline focus:outline-none focus:ring-2 focus:ring-accent rounded"
              >
                View sample report
                <ArrowRight className="h-4 w-4" />
              </Link>
            </motion.div>

            <p className="font-mono text-xs text-muted">
              Testnet only. Pre-audit triage, not a certified audit.
            </p>
          </div>

          {/* Right ~55%: Ledger feed bleeding off right edge */}
          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, x: 14 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.45, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-7 lg:-mr-12"
          >
            <LedgerFeed />
          </motion.div>
        </div>

        {/* Connected TreasuryVault Code Window + Report Card Panel */}
        <motion.div
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.48, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="mt-12 grid grid-cols-1 divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface lg:grid-cols-12 lg:divide-x lg:divide-y-0"
        >
          {/* Left: TreasuryVault code window */}
          <div className="lg:col-span-7">
            <div className="flex items-center justify-between border-b border-border bg-surface-muted px-4 py-2.5 text-xs">
              <span className="font-mono text-foreground">TreasuryVault.sol</span>
              <span className="font-mono text-muted">Example input</span>
            </div>
            <div className="overflow-x-auto p-4 font-mono text-xs leading-6">
              {sampleLines.map((line, i) => (
                <div key={i} className="flex gap-4">
                  <span className="w-5 shrink-0 select-none text-right tabular-nums text-muted">
                    {i + 1}
                  </span>
                  <span className="whitespace-pre text-foreground">{line || " "}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Connected report panel */}
          <div className="flex flex-col justify-between p-5 lg:col-span-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                <span className="font-mono text-xs text-muted">REPORT PREVIEW</span>
                <span className="font-mono text-xs tabular-nums text-foreground">Risk 69/100</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity="Critical" />
                <VerifiedBadge verified={true} />
              </div>

              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Reentrancy in withdraw()
                </h2>
                <p className="mt-1 font-mono text-xs text-muted">
                  TreasuryVault.sol · lines 11–19
                </p>
              </div>

              <p className="text-sm text-muted">
                ETH is transferred before resetting{" "}
                <span className="font-mono text-foreground">balances[msg.sender]</span>, allowing
                recursive withdrawals.
              </p>

              <div className="rounded-lg border border-border bg-background p-3">
                <p className="font-mono text-[11px] uppercase text-muted">Suggested fix</p>
                <p className="mt-1 text-xs text-foreground">
                  Set balances[msg.sender] = 0 before the external call and add ReentrancyGuard.
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-border pt-3 text-xs">
              <span className="font-mono text-muted">test/PoCReentrancy.t.sol</span>
              <Link href="/report/sample" className="font-medium text-accent hover:underline">
                Open sample report
              </Link>
            </div>
          </div>
        </motion.div>
      </section>

      {/* 2. How it works (horizontal rail, full-width 1px section divider) */}
      <motion.section
        id="how-it-works"
        {...sectionMotion()}
        className="relative z-10 scroll-mt-16 border-b border-border px-5 py-14 lg:px-10"
      >
        <div className="mb-8">
          <p className="font-mono text-xs uppercase tracking-wider text-muted">Workflow</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            How it works
          </h2>
        </div>

        <div className="relative">
          <motion.div
            aria-hidden="true"
            initial={prefersReduced ? { opacity: 0 } : { scaleX: 0 }}
            whileInView={prefersReduced ? { opacity: 1 } : { scaleX: 1 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: "left center" }}
            className="hidden h-px w-full bg-border md:block md:translate-y-4"
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            {HOW_IT_WORKS.map((item) => (
              <div
                key={item.step}
                className="relative rounded-lg border border-border bg-surface p-5 transition-colors hover:border-border-hover"
              >
                <span className="inline-block rounded border border-border bg-background px-2 py-0.5 font-mono text-xs font-medium text-accent">
                  {item.step}
                </span>
                <h3 className="mt-3 text-sm font-semibold text-foreground">{item.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </motion.section>

      {/* 3. Wallet safety (compact full-width table) */}
      <motion.section
        id="security"
        {...sectionMotion()}
        className="relative z-10 scroll-mt-16 border-b border-border px-5 py-14 lg:px-10"
      >
        <div className="mb-6">
          <p className="font-mono text-xs uppercase tracking-wider text-muted">On-chain rules</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Wallet safety limits
          </h2>
        </div>

        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-muted font-mono text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3">Rule</th>
                <th className="px-4 py-3">What it does</th>
                <th className="px-4 py-3 text-right">Default</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {SAFETY_RULES.map((row) => (
                <tr key={row.rule}>
                  <td className="px-4 py-3 font-medium text-foreground">{row.rule}</td>
                  <td className="px-4 py-3 text-muted">{row.description}</td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                    {row.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </motion.section>

      {/* 4. Under the hood (animated architecture diagram) */}
      <motion.section
        {...sectionMotion()}
        className="relative z-10 border-b border-border px-5 py-14 lg:px-10"
      >
        <div className="mb-6">
          <p className="font-mono text-xs uppercase tracking-wider text-muted">Architecture</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Under the hood
          </h2>
        </div>

        <ArchitectureDiagram />
      </motion.section>

      {/* 5. FAQ */}
      <motion.section
        id="faq"
        {...sectionMotion()}
        className="relative z-10 scroll-mt-16 border-b border-border px-5 py-14 lg:px-10"
      >
        <div className="max-w-3xl space-y-5">
          <div>
            <p className="font-mono text-xs uppercase tracking-wider text-muted">Details</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">FAQ</h2>
          </div>

          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            {FAQ_ITEMS.map((item, idx) => {
              const expanded = openFaq === idx;
              return (
                <div key={item.q} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpenFaq(expanded ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left text-sm font-medium text-foreground hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-inset focus:ring-accent"
                  >
                    <span>{item.q}</span>
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
                    )}
                  </button>
                  {expanded && (
                    <div className="border-t border-border bg-surface-muted/30 px-4 py-3 text-sm text-muted">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </motion.section>

      {/* 6. Final CTA */}
      <motion.section {...sectionMotion()} className="relative z-10 px-5 py-14 lg:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-6">
          <div>
            <h2 className="text-lg font-semibold text-foreground">
              Run a pre-audit triage scan on Base Sepolia
            </h2>
            <p className="mt-1 text-sm text-muted">
              Open the scan workspace or inspect the built-in TreasuryVault sample report.
            </p>
          </div>

          <div className="flex items-center gap-4">
            <Link
              href="/report/sample"
              className="text-sm font-medium text-accent hover:underline"
            >
              View sample report
            </Link>
            <button
              type="button"
              onClick={(e) => triggerLaunch(e.currentTarget, "/scan")}
              className="rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
            >
              Let&apos;s go
            </button>
          </div>
        </div>
      </motion.section>
    </div>
  );
}
