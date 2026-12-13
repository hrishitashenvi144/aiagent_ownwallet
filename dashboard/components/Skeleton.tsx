import React from "react";
import Link from "next/link";

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer rounded-lg border border-border/50 ${className}`}
    />
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  actionHref,
  onAction
}: {
  title: string;
  description: string;
  actionLabel: string;
  actionHref?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface p-8 text-center">
      <p className="text-base font-medium text-foreground">{title}</p>
      <p className="mt-1 text-sm text-muted">{description}</p>
      <div className="mt-5">
        {actionHref ? (
          <Link
            href={actionHref}
            className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {actionLabel}
          </Link>
        ) : (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-transform hover:scale-[1.02] hover:bg-accent-hover focus:outline-none focus:ring-2 focus:ring-accent"
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger"
    >
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-danger-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function MockFallbackNotice() {
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
      Agent API offline. Showing simulated local data so you can test the full workflow.
    </div>
  );
}
