"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import { truncateAddress } from "@/lib/format";

interface CopyableAddressProps {
  value: string | null | undefined;
  truncate?: boolean;
  className?: string;
}

export function CopyableAddress({ value, truncate = true, className = "" }: CopyableAddressProps) {
  const [copied, setCopied] = useState(false);

  if (!value) {
    return <span className="font-mono text-xs text-muted">—</span>;
  }

  const label = truncate ? truncateAddress(value) : value;

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs ${className}`}>
      <span title={value}>{label}</span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy ${value}`}
        className="inline-flex h-5 w-5 items-center justify-center rounded border border-transparent text-muted hover:border-border hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
      >
        {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      </button>
    </span>
  );
}
