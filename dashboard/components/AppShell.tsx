"use client";

import React, { useEffect, useRef, useState } from "react";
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
  PanelLeftClose,
  PanelLeftOpen,
  PauseCircle,
  PlusSquare,
  Shield,
  ShieldAlert,
  Wallet,
  X
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { useConnect, useDisconnect } from "wagmi";
import { API_BASE, fetchAgentStatus } from "@/lib/api";
import { truncateAddress } from "@/lib/format";
import { useWalletNetwork } from "@/lib/useWalletNetwork";
import { TARGET_CHAIN_ID } from "@/lib/wagmi";
import { formatWalletError } from "@/lib/walletErrors";
import { useLaunch } from "./LaunchContext";
import { ThemeToggle } from "./ThemeToggle";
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
  const { triggerLaunch, prefetchScan, sidebarOverride, setSidebarOverride } = useLaunch();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [agentLiveState, setAgentLiveState] = useState<"online" | "paused" | "offline">("offline");
  const [isCompactViewport, setIsCompactViewport] = useState(false);

  const {
    address,
    isConnected,
    realChainId,
    chainLabel,
    wrongNetwork,
    isSwitchingChain,
    ensureBaseSepolia
  } = useWalletNetwork();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const lastPromptedChainRef = useRef<number | null>(null);

  // Default collapsed under 1100px, expanded on desktop >= 1100px
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 1099px)");
    const syncViewport = () => setIsCompactViewport(mq.matches);
    syncViewport();
    mq.addEventListener("change", syncViewport);
    return () => mq.removeEventListener("change", syncViewport);
  }, []);

  const collapsed = sidebarOverride !== null ? sidebarOverride : isCompactViewport;

  // Global Ctrl+B / Cmd+B shortcut to toggle sidebar in the app shell
  useEffect(() => {
    if (isLanding) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOverride(!collapsed);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLanding, collapsed, setSidebarOverride]);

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

  // Auto-prompt once when connected on a non-Base Sepolia network
  useEffect(() => {
    if (!isConnected) {
      lastPromptedChainRef.current = null;
      return;
    }
    if (!wrongNetwork || realChainId === undefined) {
      if (!wrongNetwork) {
        lastPromptedChainRef.current = null;
        setWalletError(null);
      }
      return;
    }
    if (lastPromptedChainRef.current === realChainId) return;
    lastPromptedChainRef.current = realChainId;
    ensureBaseSepolia().catch((err) => {
      setWalletError(formatWalletError(err).message);
    });
  }, [isConnected, wrongNetwork, realChainId, ensureBaseSepolia]);

  const handleSwitchToBaseSepolia = () => {
    setWalletError(null);
    ensureBaseSepolia().catch((err) => {
      setWalletError(formatWalletError(err).message);
    });
  };

  const handleConnect = () => {
    setWalletError(null);
    const connector = connectors[0];
    if (!connector) {
      setWalletError("No browser wallet detected. Install MetaMask to continue.");
      return;
    }
    connect(
      { connector },
      {
        onError: (err) => setWalletError(formatWalletError(err).message)
      }
    );
  };

  const statusMeta =
    agentLiveState === "online"
      ? { label: "Agent online", dot: "bg-success", text: "text-success" }
      : agentLiveState === "paused"
      ? { label: "Paused", dot: "bg-warning", text: "text-warning" }
      : { label: "Offline", dot: "bg-muted", text: "text-muted" };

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
              <ThemeToggle />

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
  // 2. Persistent Collapsible Left Sidebar App Shell (all app routes)
  // -------------------------------------------------------------------------
  const pageMeta = getPageMeta(pathname);
  const avatarInitials = address ? address.slice(2, 4).toUpperCase() : "0x";

  const renderSidebarContent = (isCollapsed: boolean, showToggle: boolean) => (
    <div className="flex h-full flex-col justify-between bg-surface select-none">
      <div>
        {/* Top bar: Logo + Collapse toggle + Workspace switcher */}
        <div className="border-b border-border p-3">
          <div
            className={`flex items-center ${
              isCollapsed ? "flex-col gap-2" : "justify-between gap-2"
            }`}
          >
            <Link
              href="/"
              title="AuditAgent home"
              className="flex items-center gap-2 overflow-hidden rounded p-1 text-sm font-semibold tracking-tight text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-accent" aria-hidden="true" />
              {!isCollapsed && <span className="whitespace-nowrap">AuditAgent</span>}
            </Link>

            {showToggle && (
              <button
                type="button"
                onClick={() => setSidebarOverride(!isCollapsed)}
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
                title={isCollapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-muted transition-colors hover:border-border hover:bg-surface-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {isCollapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            )}
          </div>

          {!isCollapsed && (
            <button
              type="button"
              title="Agent 01 · Base Sepolia"
              className="mt-3 flex w-full items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <span className="truncate font-mono">Agent 01 · Base Sepolia</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
            </button>
          )}
        </div>

        {/* Navigation groups */}
        <nav aria-label="App sidebar" className="space-y-4 p-2.5">
          {SIDEBAR_GROUPS.map((group) => (
            <div key={group.title}>
              {!isCollapsed && (
                <p className="mb-1.5 whitespace-nowrap px-2.5 font-mono text-[11px] font-medium uppercase tracking-wider text-muted">
                  {group.title}
                </p>
              )}

              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.match(pathname);
                  return (
                    <li key={item.href} className="group relative">
                      <Link
                        href={item.href}
                        title={isCollapsed ? item.label : undefined}
                        className={`relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-accent ${
                          isCollapsed ? "justify-center" : "justify-between"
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
                        <span className="flex items-center gap-2.5 overflow-hidden">
                          <Icon className="h-4 w-4 shrink-0" />
                          {!isCollapsed && (
                            <span className="whitespace-nowrap">{item.label}</span>
                          )}
                        </span>

                        {!isCollapsed && item.badge && (
                          <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted">
                            {item.badge}
                          </span>
                        )}
                      </Link>

                      {/* Tooltip on hover/focus when collapsed */}
                      {isCollapsed && (
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute left-full top-1/2 z-50 ml-2.5 -translate-y-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
                        >
                          {item.label}
                          {item.badge ? ` (${item.badge})` : ""}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      {/* Bottom meta: network badge, status pill (shrinks to dot), docs, wallet (shrinks to avatar/dot) */}
      <div className="space-y-2 border-t border-border p-2.5">
        {!isCollapsed && (
          <div className="flex items-center justify-between gap-2 px-1">
            <span
              className={`truncate font-mono text-[11px] ${
                wrongNetwork ? "text-warning" : "text-muted"
              }`}
              title={isConnected ? chainLabel : `Target: Base Sepolia (${TARGET_CHAIN_ID})`}
            >
              {isConnected ? chainLabel : `Base Sepolia (${TARGET_CHAIN_ID})`}
            </span>
            <Link
              href="/#how-it-works"
              className="shrink-0 text-xs text-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent rounded"
            >
              Docs
            </Link>
          </div>
        )}

        <div className={`group relative ${isCollapsed ? "flex justify-center" : ""}`}>
          <Link
            href="/owner"
            title={isCollapsed ? statusMeta.label : undefined}
            aria-label={statusMeta.label}
            className={`flex items-center gap-2 rounded-lg border border-border bg-background text-xs font-medium hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent ${
              isCollapsed ? "h-9 w-9 justify-center p-0" : "w-full justify-between px-2.5 py-1.5"
            }`}
          >
            <span className="flex items-center gap-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusMeta.dot}`} />
              {!isCollapsed && <span className={statusMeta.text}>{statusMeta.label}</span>}
            </span>
            {!isCollapsed && <span className="font-mono text-[10px] text-muted">status</span>}
          </Link>

          {isCollapsed && (
            <span
              role="tooltip"
              className="pointer-events-none absolute left-full top-1/2 z-50 ml-2.5 -translate-y-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
            >
              {statusMeta.label}
            </span>
          )}
        </div>

        {isCollapsed ? (
          <div className="group relative flex justify-center">
            {wrongNetwork ? (
              <button
                type="button"
                onClick={handleSwitchToBaseSepolia}
                disabled={isSwitchingChain}
                aria-label={`Switch to Base Sepolia (${TARGET_CHAIN_ID})`}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-warning-border bg-warning-soft font-mono text-xs text-warning disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                !
              </button>
            ) : isConnected && address ? (
              <button
                type="button"
                onClick={() => disconnect()}
                aria-label={`Wallet ${truncateAddress(address)} — disconnect`}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background font-mono text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {avatarInitials}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnect}
                disabled={isPending}
                aria-label="Connect wallet"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background text-muted hover:border-border-hover hover:text-foreground disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <Wallet className="h-4 w-4" />
              </button>
            )}

            <span
              role="tooltip"
              className="pointer-events-none absolute left-full top-1/2 z-50 ml-2.5 -translate-y-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
            >
              {wrongNetwork
                ? "Switch to Base Sepolia"
                : isConnected && address
                ? `${truncateAddress(address)} (click to disconnect)`
                : "Connect wallet"}
            </span>
          </div>
        ) : (
          <div className="relative">
            {wrongNetwork ? (
              <button
                type="button"
                onClick={handleSwitchToBaseSepolia}
                disabled={isSwitchingChain}
                className="w-full rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1.5 text-xs font-medium text-warning hover:opacity-90 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {isSwitchingChain ? "Switching…" : `Switch to Base Sepolia (${TARGET_CHAIN_ID})`}
              </button>
            ) : isConnected && address ? (
              <div>
                <button
                  type="button"
                  onClick={() => setWalletMenuOpen((v) => !v)}
                  className="flex w-full items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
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
                      className="w-full rounded px-2 py-1.5 text-left text-xs text-danger hover:bg-surface-muted"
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
                className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {isPending ? "Connecting…" : "Connect wallet"}
              </button>
            )}
            {walletError && (
              <p role="alert" className="mt-1.5 text-[11px] leading-snug text-danger">
                {walletError}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* Desktop & Tablet Collapsible Sidebar (240px <-> 64px animated over 200ms) */}
      <motion.aside
        initial={false}
        animate={{ width: collapsed ? 64 : 240 }}
        transition={{
          duration: prefersReduced ? 0 : 0.2,
          ease: [0.22, 1, 0.36, 1]
        }}
        className="hidden md:block shrink-0 border-r border-border sticky top-0 h-screen z-30"
      >
        {renderSidebarContent(collapsed, true)}
      </motion.aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden bg-backdrop"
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
              className="absolute right-2.5 top-3 rounded p-1 text-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebarContent(false, false)}
          </div>
        </div>
      )}

      {/* Main Content Area (smoothly fills freed width with no layout jump) */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-5 py-3 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg border border-border bg-surface p-1.5 text-muted hover:text-foreground md:hidden focus:outline-none focus:ring-2 focus:ring-accent"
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
              className="hidden w-52 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs text-muted placeholder:text-muted focus:outline-none sm:block"
            />

            <ThemeToggle />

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

        {agentLiveState === "offline" && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-5 py-2 text-xs text-muted lg:px-8"
          >
            <span>
              <strong className="font-medium text-foreground">Agent API offline:</strong> Unable to reach{" "}
              <code className="font-mono text-[11px] text-foreground">{API_BASE}</code>. Showing fallback demo data where available.
            </span>
            <span className="font-mono text-[11px] text-muted">Offline mode</span>
          </div>
        )}

        {wrongNetwork && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-warning-border bg-warning-soft px-5 py-2.5 text-xs lg:px-8"
          >
            <span className="text-warning">
              Wrong wallet network: <strong>{chainLabel}</strong>. Switch to Base Sepolia (
              {TARGET_CHAIN_ID}) to mint USDC, pay, or sign owner actions.
            </span>
            <button
              type="button"
              onClick={handleSwitchToBaseSepolia}
              disabled={isSwitchingChain}
              className="rounded-lg border border-warning-border bg-surface px-3 py-1 font-medium text-foreground hover:border-border-hover disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {isSwitchingChain ? "Switching…" : "Switch to Base Sepolia"}
            </button>
          </div>
        )}

        <main className="w-full flex-1 p-5 lg:p-8">{children}</main>
        <Footer fullWidth />
      </div>
    </div>
  );
}
