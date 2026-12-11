"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";

function FlowArrow({ reverse = false }: { reverse?: boolean }) {
  const prefersReduced = useReducedMotion();

  return (
    <div className="relative flex h-6 items-center justify-center md:h-auto md:w-12">
      {/* Vertical line on mobile, horizontal line on desktop */}
      <div className="h-full w-px bg-border md:h-px md:w-full" />
      {!prefersReduced && (
        <motion.span
          aria-hidden="true"
          className="hidden h-1.5 w-1.5 rounded-full bg-accent md:block md:absolute"
          initial={{ x: reverse ? 20 : -20, opacity: 0 }}
          animate={{ x: reverse ? -20 : 20, opacity: [0, 1, 1, 0] }}
          transition={{
            duration: 1.8,
            repeat: Infinity,
            ease: "linear",
            repeatDelay: 0.4
          }}
        />
      )}
    </div>
  );
}

export function ArchitectureDiagram() {
  return (
    <div className="rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-col items-stretch justify-between gap-2 md:flex-row md:items-center">
        {/* Node 1: Client */}
        <div className="flex-1 rounded-lg border border-border bg-background p-4">
          <p className="text-xs font-medium text-muted">Client</p>
          <p className="mt-1 text-sm font-semibold text-foreground">Browser + Wallet</p>
          <p className="mt-1 text-xs text-muted">Submits Solidity, pays USDC via x402.</p>
        </div>

        <FlowArrow />

        {/* Node 2: Agent Core */}
        <div className="flex-1 rounded-lg border border-accent/40 bg-background p-4">
          <p className="text-xs font-medium text-accent">Agent Core</p>
          <p className="mt-1 text-sm font-semibold text-foreground">FastAPI + State Loop</p>
          <p className="mt-1 text-xs text-muted">
            Verifies tx receipt, plans depth within 70% cap, logs traces to SQLite.
          </p>
        </div>

        <FlowArrow />

        {/* Node 3 & 4: Execution targets */}
        <div className="flex flex-1 flex-col gap-3">
          <div className="rounded-lg border border-border bg-background p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted">Analysis Sandbox</p>
              <span className="rounded border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted">
                soon
              </span>
            </div>
            <p className="mt-1 text-xs text-foreground">
              Slither, Aderyn, and Foundry PoC verification in a no-network container.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-background p-3.5">
            <p className="text-xs font-medium text-muted">Smart Contracts</p>
            <p className="mt-1 text-xs text-foreground">
              AgentWallet, Escrow, and ReputationRegistry on Base Sepolia.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
