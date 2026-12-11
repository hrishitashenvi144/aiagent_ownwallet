"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";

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

const VISIBLE_ROWS = 8;
const ROW_HEIGHT_PX = 44;

function formatClock(stepIndex: number): string {
  const base = new Date(Date.UTC(2026, 11, 11, 14, 10, 0) + stepIndex * 3000);
  return base.toISOString().slice(11, 19);
}

// Strictly descending timestamps: index 0 is newest (step 7), index 7 is oldest (step 0)
const INITIAL_ENTRIES: LedgerEntry[] = Array.from({ length: VISIBLE_ROWS }, (_, idx) => {
  const stepIndex = VISIBLE_ROWS - 1 - idx;
  const tpl = STREAM_TEMPLATES[stepIndex % STREAM_TEMPLATES.length];
  return {
    ...tpl,
    id: stepIndex + 1,
    time: formatClock(stepIndex)
  };
});

const LedgerRow = React.memo(function LedgerRow({
  row,
  fadeIn
}: {
  row: LedgerEntry;
  fadeIn: boolean;
}) {
  const toneClass =
    row.tone === "positive"
      ? "text-emerald-400"
      : row.tone === "negative"
      ? "text-amber-400"
      : "text-muted";

  return (
    <motion.div
      initial={fadeIn ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      style={{ height: `${ROW_HEIGHT_PX}px` }}
      className="grid h-[44px] grid-cols-12 items-center border-b border-border px-4 font-mono text-xs last:border-b-0"
    >
      <span className="col-span-3 tabular-nums text-muted sm:col-span-2">{row.time}</span>
      <span className="col-span-4 truncate font-medium text-foreground sm:col-span-4">
        {row.event}
      </span>
      <span className="hidden truncate text-muted sm:col-span-3 sm:block">{row.ref}</span>
      <span className={`col-span-5 text-right tabular-nums sm:col-span-3 ${toneClass}`}>
        {row.amount}
      </span>
    </motion.div>
  );
});

export function LedgerFeed() {
  const prefersReduced = useReducedMotion();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stepCounterRef = useRef<number>(VISIBLE_ROWS);

  const [entries, setEntries] = useState<LedgerEntry[]>(INITIAL_ENTRIES);
  const [exitingRow, setExitingRow] = useState<LedgerEntry | null>(null);
  const [newestId, setNewestId] = useState<number | null>(null);
  const [isInView, setIsInView] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(true);

  useEffect(() => {
    const onVisChange = () => {
      setIsTabVisible(document.visibilityState === "visible");
    };
    onVisChange();
    document.addEventListener("visibilitychange", onVisChange);
    return () => document.removeEventListener("visibilitychange", onVisChange);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries[0]) {
          setIsInView(obsEntries[0].isIntersecting);
        }
      },
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (prefersReduced || !isInView || !isTabVisible) return;

    const timer = window.setInterval(() => {
      const nextStep = stepCounterRef.current;
      stepCounterRef.current += 1;
      const tpl = STREAM_TEMPLATES[nextStep % STREAM_TEMPLATES.length];
      const nextEntry: LedgerEntry = {
        ...tpl,
        id: nextStep + 1,
        time: formatClock(nextStep)
      };

      setNewestId(nextEntry.id);
      setEntries((prev) => {
        const dropped = prev[prev.length - 1] ?? null;
        if (dropped) {
          setExitingRow(dropped);
        }
        return [nextEntry, ...prev.slice(0, VISIBLE_ROWS - 1)];
      });
    }, 2500);

    return () => window.clearInterval(timer);
  }, [prefersReduced, isInView, isTabVisible]);

  useEffect(() => {
    if (!exitingRow) return;
    const clearTimer = window.setTimeout(() => setExitingRow(null), 260);
    return () => window.clearTimeout(clearTimer);
  }, [exitingRow]);

  return (
    <div ref={containerRef} className="overflow-hidden rounded-lg border border-border bg-surface">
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

      {/* Fixed-height 8-row body (8 * 44px = 352px) — never resizes or jumps */}
      <div
        style={{ height: `${VISIBLE_ROWS * ROW_HEIGHT_PX}px` }}
        className="relative h-[352px] overflow-hidden"
      >
        {entries.map((row) => (
          <LedgerRow key={row.id} row={row} fadeIn={row.id === newestId && !prefersReduced} />
        ))}

        {/* Fading exit overlay for oldest row at the bottom slot */}
        {exitingRow && !prefersReduced && (
          <motion.div
            key={`exit-${exitingRow.id}`}
            aria-hidden="true"
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            style={{ height: `${ROW_HEIGHT_PX}px` }}
            className="pointer-events-none absolute bottom-0 left-0 right-0 grid h-[44px] grid-cols-12 items-center bg-surface px-4 font-mono text-xs"
          >
            <span className="col-span-3 tabular-nums text-muted sm:col-span-2">
              {exitingRow.time}
            </span>
            <span className="col-span-4 truncate font-medium text-foreground sm:col-span-4">
              {exitingRow.event}
            </span>
            <span className="hidden truncate text-muted sm:col-span-3 sm:block">
              {exitingRow.ref}
            </span>
            <span className="col-span-5 text-right tabular-nums text-muted sm:col-span-3">
              {exitingRow.amount}
            </span>
          </motion.div>
        )}
      </div>

      {/* Fixed summary footer */}
      <div className="flex items-center justify-between border-t border-border bg-surface-muted px-4 py-2.5 font-mono text-xs">
        <span className="text-muted">MAX SPEND CAP: 70% OF REVENUE</span>
        <span className="tabular-nums text-foreground">MIN MARGIN: 30.0%</span>
      </div>
    </div>
  );
}
