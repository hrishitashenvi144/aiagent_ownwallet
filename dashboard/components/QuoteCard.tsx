import React from "react";
import { ScanDepth } from "@/lib/types";

interface QuoteCardProps {
  depth: ScanDepth;
  price: number;
  timeEstimate: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}

export default function QuoteCard({
  depth,
  price,
  timeEstimate,
  description,
  selected,
  onSelect
}: QuoteCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`w-full rounded-lg border p-4 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[#2dd4bf] ${
        selected
          ? "border-[#2dd4bf] bg-surface"
          : "border-border bg-surface hover:bg-surface-muted/50"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold capitalize text-foreground">{depth}</span>
        <span className="text-sm font-semibold tabular-nums text-foreground">
          {price.toFixed(2)} USDC
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">{description}</p>
      <p className="mt-2 text-xs tabular-nums text-muted">Est. {timeEstimate}</p>
    </button>
  );
}
