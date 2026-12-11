"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BookOpen,
  ChevronDown,
  FileCode2,
  FileText,
  GitBranch,
  Layers,
  Menu,
  PauseCircle,
  PlusSquare,
  Shield,
  ShieldAlert,
  X
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { fetchAgentStatus } from "@/lib/api";
import { truncateAddress } from "@/lib/format";
import { useLaunch } from "./LaunchContext";
import Footer from "./Footer";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  match: (pathname: string) => boolean;
}

const SIDEBAR_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Scan",
    items: [
      {
        href: "/scan",
        label: "New scan",
        icon: PlusSquare,
        match: (p) => p === "/scan"
      },
      {
        href: "/jobs",
        label: "Jobs",
        icon: Layers,
        match: (p) => p === "/jobs"
      },
      {
        href: "/reports",
        label: "Reports",
        icon: FileText,
        match: (p) => p === "/reports" || p.startsWith("/report/") || p.startsWith("/jobs/")
      }
    ]
  },
  {
    title: "Agent",
    items: [
      {
        href: "/owner",
        label: "Overview",
        icon: Activity,
        match: (p) => p === "/owner"
      },
      {
        href: "/ledger",
        label: "Ledger",
        icon: BookOpen,
        match: (p) => p === "/ledger"
      },
      {
        href: "/traces",
        label: "Traces",
        icon: GitBranch,
        match: (p) => p === "/traces"
      }
    ]
  },
  {
    title: "Safety",
    items: [
      {
        href: "/limits",
        label: "Wallet limits",
        icon: Shield,
        match: (p) => p === "/limits"
      },
      {
        href: "/security-tests",
        label: "Security tests",
        icon: ShieldAlert,
        badge: "soon",
        match: (p) => p === "/security-tests"
      },
      {
        href: "/pause",
        label: "Emergency pause",
        icon: PauseCircle,
        match: (p) => p === "/pause"
      }
    ]
  }
];

function getPageMeta(pathname: string): {
  title: string;
  breadcrumb: string;
  action?: { label: string; href: string };
} {
  if (pathname === "/scan") {
    return {
      title: "New scan",
      breadcrumb: "Scan / New scan",
      action: { label: "Sample report", href: "/report/sample" }
    };
  }
  if (pathname === "/jobs") {
    return {
      title: "Jobs",
      breadcrumb: "Scan / Jobs",
      action: { label: "New scan", href: "/scan" }
    };
  }
  if (pathname === "/reports" || pathname.startsWith("/report/") || pathname.startsWith("/jobs/")) {
    return {
      title: pathname === "/reports" ? "Reports" : "Triage report",
      breadcrumb: pathname === "/reports" ? "Scan / Reports" : "Scan / Reports / Detail",
      action: { label: "New scan", href: "/scan" }
    };
  }
  if (pathname === "/owner") {
    return {
      title: "Overview",
      breadcrumb: "Agent / Overview",
      action: { label: "Ledger", href: "/ledger" }
    };
  }
  if (pathname === "/ledger") {
    return {
      title: "Ledger",
      breadcrumb: "Agent / Ledger",
      action: { label: "Overview", href: "/owner" }
    };
  }
  if (pathname === "/traces") {
    return {
      title: "Traces",
      breadcrumb: "Agent / Traces",
      action: { label: "New scan", href: "/scan" }
    };
  }
  if (pathname === "/limits") {
    return {
      title: "Wallet limits",
      breadcrumb: "Safety / Wallet limits",
      action: { label: "Emergency pause", href: "/pause" }
    };
  }
  if (pathname === "/security-tests") {
    return {
      title: "Security tests",
      breadcrumb: "Safety / Security tests",
      action: { label: "Wallet limits", href: "/limits" }
    };
  }
  if (pathname === "/pause") {
    return {
      title: "Emergency pause",
      breadcrumb: "Safety / Emergency pause",
      action: { label: "Overview", href: "/owner" }
    };
  }
  return { title: "AuditAgent", breadcrumb: "Workspace" };
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isLanding = pathname === "/";
  const prefersReduced = useReducedMotion();
  const { triggerLaunch, prefetchScan } = useLaunch();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [agentLiveState, setAgentLiveState] = useState<"online" | "paused" | "offline">("offline");

  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  useEffect(() => {
    setMobileOpen(false);
    setWalletMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await fetchAgentStatus();
        if (!active) return;
        if (res.isMock) setAgentLiveState("offline");
        else if (res.data.is_paused) setAgentLiveState("paused");
        else setAgentLiveState("online");
      } catch {
        if (active) setAgentLiveState("offline");
      }
    };
    poll();
    const timer = setInterval(poll, 15_000);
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
      setWalletError("No browser wallet detected.");
      return;
    }
    connect(
      { connector },
      {
        onError: () => setWalletError("Install MetaMask or Coinbase Wallet to connect.")
      }
    );
  };

  const statusMeta =
    agentLiveState === "online"
      ? { label: "Agent online", dot: "bg-emerald-500", text: "text-emerald-400" }
      : agentLiveState === "paused"
      ? { label: "Paused", dot: "bg-amber-500", text: "text-amber-400" }
      : { label: "Offline", dot: "bg-zinc-500", text: "text-muted" };

  // -------------------------------------------------------------------------
  // 1. Full-Width Landing Shell (route "/")
  // -------------------------------------------------------------------------
  if (isLanding) {
    return (
      <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
        <header className="sticky top-0 z-30 w-full border-b border-border bg-background">
          <div className="flex w-full items-center justify-between px-6 py-3 lg:px-10">
            <div className="flex items-center gap-8">
              <Link
                href="/"
                className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground focus:outline-none focus:ring-2 focus:ring-accent rounded"
              >
                <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
                AuditAgent
              </Link>

              <nav aria-label="Landing sections" className="hidden items-center gap-1 sm:flex">
                <a
                  href="#how-it-works"
                  className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:text-foreground"
                >
                  How it works
                </a>
                <a
                  href="#security"
                  className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:text-foreground"
                >
                  Security
                </a>
                <a
                  href="#faq"
                  className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:text-foreground"
                >
                  FAQ
                </a>
              </nav>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                href="/owner"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-border-hover"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
                <span className={statusMeta.text}>{statusMeta.label}</span>
              </Link>

              <button
                type="button"
                onMouseEnter={prefetchScan}
                onFocus={prefetchScan}
                onClick={(e) => triggerLaunch(e.currentTarget, "/scan")}
                className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
              >
                Launch app
              </button>
            </div>
          </div>
        </header>

        <main className="w-full flex-1">{children}</main>
        <Footer fullWidth />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 2. Persistent Left Sidebar App Shell (all app routes)
  // -------------------------------------------------------------------------
  const pageMeta = getPageMeta(pathname);

  const renderSidebarContent = (collapsedRail: boolean) => (
    <div className="flex h-full flex-col justify-between bg-surface">
      <div>
        {/* Logo + Workspace switcher */}
        <div className="border-b border-border p-3 min-[1100px]:p-4">
          <Link
            href="/"
            className={`flex items-center gap-2 rounded text-sm font-semibold tracking-tight text-foreground focus:outline-none focus:ring-2 focus:ring-accent ${
              collapsedRail ? "justify-center" : ""
            }`}
          >
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-accent" aria-hidden="true" />
            <span className={collapsedRail ? "hidden" : "inline"}>AuditAgent</span>
          </Link>

          <button
            type="button"
            title="Agent 01 · Base Sepolia"
            className={`mt-3 flex w-full items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:border-border-hover ${
              collapsedRail ? "hidden" : ""
            }`}
          >
            <span className="truncate font-mono">Agent 01 · Base Sepolia</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
          </button>
        </div>

        {/* Navigation groups */}
        <nav aria-label="App sidebar" className="space-y-5 p-2.5 min-[1100px]:p-3">
          {SIDEBAR_GROUPS.map((group) => (
            <div key={group.title}>
              {!collapsedRail && (
                <p className="mb-1.5 px-2.5 font-mono text-[11px] font-medium uppercase tracking-wider text-muted">
                  {group.title}
                </p>
              )}

              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.match(pathname);
                  return (
                    <li key={item.href} className="relative">
                      <Link
                        href={item.href}
                        title={collapsedRail ? item.label : undefined}
                        className={`relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-accent ${
                          collapsedRail ? "justify-center" : "justify-between"
                        } ${
                          active
                            ? "bg-surface-muted text-foreground"
                            : "text-muted hover:bg-surface-muted/50 hover:text-foreground"
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId={prefersReduced ? undefined : "sidebar-active-indicator"}
                            transition={{ duration: 0.2, ease: "easeOut" }}
                            aria-hidden="true"
                            className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-accent"
                          />
                        )}
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" />
                          {!collapsedRail && <span>{item.label}</span>}
                        </span>

                        {!collapsedRail && item.badge && (
                          <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted">
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      {/* Bottom meta: network badge, status pill, docs, wallet */}
      <div className="space-y-2 border-t border-border p-2.5 min-[1100px]:p-3">
        {!collapsedRail && (
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="font-mono text-[11px] text-muted">Base Sepolia</span>
            <Link href="/#how-it-works" className="text-xs text-muted hover:text-foreground">
              Docs
            </Link>
          </div>
        )}

        <Link
          href="/owner"
          title={statusMeta.label}
          className={`flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:border-border-hover ${
            collapsedRail ? "justify-center" : "justify-between"
          }`}
        >
          <span className="flex items-center gap-2">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusMeta.dot}`} />
            {!collapsedRail && <span className={statusMeta.text}>{statusMeta.label}</span>}
          </span>
          {!collapsedRail && <span className="font-mono text-[10px] text-muted">status</span>}
        </Link>

        {!collapsedRail && (
          <div className="relative">
            {wrongNetwork ? (
              <button
                type="button"
                onClick={() => switchChain({ chainId: baseSepolia.id })}
                className="w-full rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-400 hover:bg-amber-500/20"
              >
                Switch to Base Sepolia
              </button>
            ) : isConnected && address ? (
              <div>
                <button
                  type="button"
                  onClick={() => setWalletMenuOpen((v) => !v)}
                  className="flex w-full items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground hover:border-border-hover"
                >
                  <span>{truncateAddress(address)}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted" />
                </button>
                {walletMenuOpen && (
                  <div className="mt-1 rounded-lg border border-border bg-background p-1">
                    <button
                      type="button"
                      onClick={() => {
                        disconnect();
                        setWalletMenuOpen(false);
                      }}
                      className="w-full rounded px-2 py-1.5 text-left text-xs text-red-400 hover:bg-surface-muted"
                    >
                      Disconnect wallet
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={handleConnect}
                disabled={isPending}
                className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:border-border-hover disabled:opacity-60"
              >
                {isPending ? "Connecting…" : "Connect wallet"}
              </button>
            )}
            {walletError && <p className="mt-1 text-[11px] text-muted">{walletError}</p>}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* Desktop & Tablet Sidebar (64px icon rail under 1100px, 240px at >=1100px, hidden on mobile) */}
      <aside className="hidden md:block md:w-16 min-[1100px]:w-[240px] shrink-0 border-r border-border sticky top-0 h-screen">
        <div className="h-full min-[1100px]:hidden">{renderSidebarContent(true)}</div>
        <div className="hidden h-full min-[1100px]:block">{renderSidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden bg-black/60"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation drawer"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="relative h-full w-[240px] border-r border-border bg-surface"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="absolute right-2.5 top-3 rounded p-1 text-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebarContent(false)}
          </div>
        </div>
      )}

      {/* Main Content Area (fills remaining width, zero centered max-width cap) */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-5 py-3 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg border border-border bg-surface p-1.5 text-muted hover:text-foreground md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <p className="font-mono text-[11px] text-muted">{pageMeta.breadcrumb}</p>
              <h1 className="text-base font-semibold tracking-tight text-foreground">
                {pageMeta.title}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="search"
              aria-label="Search jobs or addresses"
              placeholder="Filter jobs, tx… (soon)"
              readOnly
              className="hidden w-52 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs text-muted placeholder:text-muted/70 focus:outline-none sm:block"
            />

            {pageMeta.action && (
              <Link
                href={pageMeta.action.href}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                {pageMeta.action.label}
              </Link>
            )}
          </div>
        </header>

        <main className="w-full flex-1 p-5 lg:p-8">{children}</main>
        <Footer fullWidth />
      </div>
    </div>
  );
}
