import React from "react";
import Link from "next/link";

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded bg-surface-muted ${className}`}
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
            className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 dark:text-zinc-950"
          >
            {actionLabel}
          </Link>
        ) : (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 dark:text-zinc-950"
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
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
    >
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100 dark:border-red-800 dark:bg-transparent dark:text-red-200"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function MockFallbackNotice() {
  return (
    <div className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-xs text-muted">
      Agent API offline. Showing simulated local data so you can inspect the full flow.
    </div>
  );
}
