"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { fetchAgentStatus } from "@/lib/api";
import { truncateAddress } from "@/lib/format";
import { useLaunch } from "./LaunchContext";

const APP_NAV_ITEMS = [
  { href: "/scan", label: "Scan" },
  { href: "/jobs", label: "Jobs" },
  { href: "/owner", label: "Owner" }
];

const LANDING_LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#security", label: "Security" },
  { href: "#faq", label: "FAQ" }
];

export default function Header() {
  const pathname = usePathname();
  const isLanding = pathname === "/";
  const { triggerLaunch } = useLaunch();

  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const [walletError, setWalletError] = useState<string | null>(null);

  const [agentLiveState, setAgentLiveState] = useState<"online" | "paused" | "offline">("offline");

  useEffect(() => {
    let active = true;
    const pollStatus = async () => {
      try {
        const res = await fetchAgentStatus();
        if (!active) return;
        if (res.isMock) {
          setAgentLiveState("offline");
        } else if (res.data.is_paused) {
          setAgentLiveState("paused");
        } else {
          setAgentLiveState("online");
        }
      } catch {
        if (active) setAgentLiveState("offline");
      }
    };
    pollStatus();
    const timer = setInterval(pollStatus, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [pathname]);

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

  const statusMeta =
    agentLiveState === "online"
      ? { label: "Agent online", dot: "bg-emerald-500", text: "text-emerald-400" }
      : agentLiveState === "paused"
      ? { label: "Paused", dot: "bg-amber-500", text: "text-amber-400" }
      : { label: "Offline", dot: "bg-zinc-500", text: "text-muted" };

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground focus:outline-none focus:ring-2 focus:ring-accent rounded"
          >
            <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
            AuditAgent
          </Link>

          <nav aria-label="Primary navigation" className="flex items-center gap-1">
            {isLanding
              ? LANDING_LINKS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
                  >
                    {item.label}
                  </a>
                ))
              : APP_NAV_ITEMS.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`) ||
                    (item.href === "/jobs" && pathname.startsWith("/report/"));
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-accent ${
                        active
                          ? "bg-surface text-foreground border border-border"
                          : "text-muted hover:text-foreground"
                      }`}
                    >
                      {item.label}
                    </Link>
                  );
                })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href="/owner"
            title="View agent wallet status in Owner console"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
            <span className={statusMeta.text}>{statusMeta.label}</span>
          </Link>

          {isLanding ? (
            <button
              type="button"
              onClick={(e) => triggerLaunch(e.currentTarget, "/scan")}
              className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
            >
              Launch app
            </button>
          ) : (
            <>
              <span className="hidden rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-muted sm:inline-flex">
                Base Sepolia · testnet
              </span>

              {wrongNetwork ? (
                <button
                  type="button"
                  onClick={() => switchChain({ chainId: baseSepolia.id })}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 hover:bg-amber-500/20 focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  Switch to Base Sepolia
                </button>
              ) : isConnected && address ? (
                <button
                  type="button"
                  onClick={() => disconnect()}
                  title="Click to disconnect wallet"
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {truncateAddress(address)}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={isPending}
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {isPending ? "Connecting…" : "Connect wallet"}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {walletError && (
        <div className="border-t border-border bg-surface px-4 py-1.5 text-center text-xs text-muted">
          {walletError}
        </div>
      )}
    </header>
  );
}
