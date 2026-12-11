import React from "react";
import Link from "next/link";

const PLANNED_SUITES = [
  { name: "Prompt injection boundaries", detail: "Verifies untrusted Solidity comments cannot override JSON planner output." },
  { name: "Sandbox isolation checks", detail: "Verifies no-network flags and CPU/memory caps on analysis containers." },
  { name: "Payment & replay proofs", detail: "Verifies malformed, underpaid, and reused tx hashes fail closed." },
  { name: "On-chain spend ceilings", detail: "Verifies PerTxCapExceeded, DailyCapExceeded, and ReserveBreached." }
];

export default function SecurityTestsPage() {
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-surface p-6">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">Adversarial security test suite</h2>
          <span className="rounded border border-border bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-muted">
            soon
          </span>
        </div>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Live attack suite results are not exposed by the API yet. Run{" "}
          <span className="font-mono text-foreground">pytest security-tests/tests/ -v</span> locally
          while API streaming is pending.
        </p>
        <div className="mt-4">
          <Link
            href="/limits"
            className="inline-flex items-center rounded-lg border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground hover:border-border-hover"
          >
            Inspect wallet limits
          </Link>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface-muted font-mono text-xs uppercase text-muted">
            <tr>
              <th className="px-4 py-3">Suite</th>
              <th className="px-4 py-3">Scope</th>
              <th className="px-4 py-3 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {PLANNED_SUITES.map((item) => (
              <tr key={item.name}>
                <td className="px-4 py-3 font-medium text-foreground">{item.name}</td>
                <td className="px-4 py-3 text-muted">{item.detail}</td>
                <td className="px-4 py-3 text-right font-mono text-xs text-muted">soon</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
