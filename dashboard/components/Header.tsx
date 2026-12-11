"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { truncateAddress } from "@/lib/format";

const NAV_ITEMS = [
  { href: "/", label: "New scan" },
  { href: "/jobs", label: "Jobs" },
  { href: "/owner", label: "Owner" }
];

export default function Header() {
  const pathname = usePathname();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const [walletError, setWalletError] = useState<string | null>(null);

  const wrongNetwork = isConnected && chainId !== baseSepolia.id && chainId !== 31337;

  const handleConnect = () => {
    setWalletError(null);
    const connector = connectors[0];
    if (!connector) {
      setWalletError("No browser wallet found.");
      return;
    }
    connect(
      { connector },
      {
        onError: () => {
          setWalletError("Install MetaMask or Coinbase Wallet to connect.");
        }
      }
    );
  };

  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="text-base font-semibold tracking-tight text-foreground focus:outline-none focus:ring-2 focus:ring-[#2dd4bf] rounded"
          >
            AuditAgent
          </Link>

          <nav aria-label="Primary navigation" className="flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-surface-muted text-foreground"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-muted px-2.5 py-1 text-xs font-medium text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-[#2dd4bf]" aria-hidden="true" />
            Base Sepolia · testnet
          </span>

          {wrongNetwork ? (
            <button
              type="button"
              onClick={() => switchChain({ chainId: baseSepolia.id })}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
            >
              Switch to Base Sepolia
            </button>
          ) : isConnected && address ? (
            <button
              type="button"
              onClick={() => disconnect()}
              title="Click to disconnect wallet"
              className="rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs font-medium text-foreground hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-[#2dd4bf]"
            >
              {truncateAddress(address)}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isPending}
              className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#2dd4bf]"
            >
              {isPending ? "Connecting…" : "Connect wallet"}
            </button>
          )}
        </div>
      </div>

      {walletError && (
        <div className="border-t border-border bg-surface-muted px-4 py-1.5 text-center text-xs text-muted">
          {walletError}
        </div>
      )}
    </header>
  );
}
