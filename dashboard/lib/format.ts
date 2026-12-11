export function truncateAddress(value: string | null | undefined, start = 6, end = 4): string {
  if (!value) return "—";
  if (value.length <= start + end + 3) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

export function formatRawUsdc(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === "") return "0.00";
  const num = Number(raw) / 1_000_000;
  if (Number.isNaN(num)) return "0.00";
  return num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatUsd(amount: number | null | undefined, decimals = 2): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return "$0.00";
  return `$${num.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function formatRelativeTime(isoDate: string | null | undefined, nowMs = Date.now()): string {
  if (!isoDate) return "—";
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) return "—";

  const diffSec = Math.round((target - nowMs) / 1000);
  const abs = Math.abs(diffSec);

  if (abs < 45) return diffSec >= 0 ? "in seconds" : "just now";
  const mins = Math.round(abs / 60);
  if (mins < 60) return diffSec >= 0 ? `in ${mins}m` : `${mins}m ago`;
  const hrs = Math.round(abs / 3600);
  if (hrs < 48) return diffSec >= 0 ? `in ${hrs}h` : `${hrs}h ago`;
  const days = Math.round(abs / 86400);
  return diffSec >= 0 ? `in ${days}d` : `${days}d ago`;
}
