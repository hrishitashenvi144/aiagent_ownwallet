import React from "react";

export default function Footer() {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs text-muted sm:px-6">
        <div className="flex items-center gap-3">
          <span className="font-medium text-foreground">AuditAgent</span>
          <span>Base Sepolia testnet</span>
        </div>
        <span>Pre-audit triage only</span>
      </div>
    </footer>
  );
}
