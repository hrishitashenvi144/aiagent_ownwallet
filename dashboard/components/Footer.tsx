import React from "react";

export default function Footer({ fullWidth = false }: { fullWidth?: boolean }) {
  return (
    <footer className="w-full border-t border-border bg-background">
      <div
        className={`flex flex-wrap items-center justify-between gap-4 px-5 py-5 text-xs text-muted lg:px-10 ${
          fullWidth ? "w-full" : "mx-auto max-w-[1200px]"
        }`}
      >
        <div className="flex items-center gap-3">
          <span className="font-medium text-foreground">AuditAgent</span>
          <span className="font-mono">Base Sepolia testnet</span>
        </div>
        <span>Pre-audit triage only</span>
      </div>
    </footer>
  );
}
