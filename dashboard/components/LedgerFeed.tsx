"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

interface LedgerEntry {
  id: number;
  time: string;
  event: string;
  ref: string;
  amount: string;
  tone: "positive" | "negative" | "neutral";
}

const STREAM_TEMPLATES: Omit<LedgerEntry, "id" | "time">[] = [
  { event: "JOB PAID", ref: "0x4a7f…1098", amount: "+15.00 USDC", tone: "positive" },
  { event: "SCAN STARTED", ref: "job-9a4b…0708", amount: "standard", tone: "neutral" },
  { event: "TOOL: SLITHER", ref: "sandbox #14", amount: "-0.0020 USD", tone: "negative" },
  { event: "FINDING VERIFIED", ref: "SWC-107 PoC", amount: "Critical", tone: "neutral" },
  { event: "ESCROW LOCKED", ref: "0x90f7…b906", amount: "-4.0000 USDC", tone: "negative" },
  { event: "REPORT DELIVERED", ref: "0x7e4c…bbcc", amount: "delivered", tone: "neutral" },
  { event: "PROFIT RECORDED", ref: "ledger #42", amount: "+10.9980 USD", tone: "positive" },
  { event: "JOB PAID", ref: "0x91e2…2345", amount: "+30.00 USDC", tone: "positive" },
  { event: "TOOL: ADERYN", ref: "sandbox #15", amount: "-0.0010 USD", tone: "negative" },
  { event: "PROFIT RECORDED", ref: "ledger #43", amount: "+24.9880 USD", tone: "positive" }
];

function formatClock(offsetSeconds: number): string {
  const base = new Date(Date.UTC(2026, 11, 11, 14, 10, 0) + offsetSeconds * 1000);
  return base.toISOString().slice(11, 19);
}

const INITIAL_ENTRIES: LedgerEntry[] = STREAM_TEMPLATES.slice(0, 7).map((item, idx) => ({
  ...item,
  id: idx + 1,
  time: formatClock(idx * 3)
}));

export function LedgerFeed() {
  const prefersReduced = useReducedMotion();
  const [entries, setEntries] = useState<LedgerEntry[]>(INITIAL_ENTRIES);

  useEffect(() => {
    if (prefersReduced) return;
    let counter = 7;

    const timer = window.setInterval(() => {
      const tpl = STREAM_TEMPLATES[counter % STREAM_TEMPLATES.length];
      counter += 1;
      const next: LedgerEntry = {
        ...tpl,
        id: counter,
        time: formatClock(counter * 3)
      };
      setEntries((prev) => [next, ...prev].slice(0, 8));
    }, 1500);

    return () => window.clearInterval(timer);
  }, [prefersReduced]);

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      {/* Terminal / Ledger window header */}
      <div className="flex items-center justify-between border-b border-border bg-surface-muted px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
          <span className="font-mono text-xs font-medium text-foreground">
            agent-ledger.log
          </span>
        </div>
        <span className="rounded border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-muted">
          Simulated activity
        </span>
      </div>

      {/* Column headers */}
      <div className="grid grid-cols-12 border-b border-border bg-background/60 px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-muted">
        <span className="col-span-3 sm:col-span-2">Time</span>
        <span className="col-span-4 sm:col-span-4">Event</span>
        <span className="hidden sm:col-span-3 sm:block">Reference</span>
        <span className="col-span-5 text-right sm:col-span-3">Delta / State</span>
      </div>

      {/* Live appending lines */}
      <div className="divide-y divide-border font-mono text-xs">
        <AnimatePresence initial={false}>
          {entries.map((row) => (
            <motion.div
              key={row.id}
              initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="grid grid-cols-12 items-center px-4 py-2.5"
            >
              <span className="col-span-3 tabular-nums text-muted sm:col-span-2">
                {row.time}
              </span>
              <span className="col-span-4 truncate font-medium text-foreground sm:col-span-4">
                {row.event}
              </span>
              <span className="hidden truncate text-muted sm:col-span-3 sm:block">
                {row.ref}
              </span>
              <span
                className={`col-span-5 text-right tabular-nums sm:col-span-3 ${
                  row.tone === "positive"
                    ? "text-emerald-400"
                    : row.tone === "negative"
                    ? "text-amber-400"
                    : "text-muted"
                }`}
              >
                {row.amount}
              </span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Summary footer */}
      <div className="flex items-center justify-between border-t border-border bg-surface-muted px-4 py-2.5 font-mono text-xs">
        <span className="text-muted">MAX SPEND CAP: 70% OF REVENUE</span>
        <span className="tabular-nums text-foreground">MIN MARGIN: 30.0%</span>
      </div>
    </div>
  );
}
