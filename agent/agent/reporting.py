"""
AuditAgent Report Builder
Assembles canonical Report JSON payloads (matching shared/schemas/report.json)
directly from the findings, tool executions, and traces produced by a job.
"""

import re
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional


SEVERITY_ORDER = {
    "Critical": 0,
    "High": 1,
    "Medium": 2,
    "Low": 3,
    "Informational": 4,
}

SEVERITY_WEIGHTS = {
    "Critical": 40.0,
    "High": 25.0,
    "Medium": 10.0,
    "Low": 4.0,
    "Informational": 1.0,
}


def extract_target_contract_name(contract_source: str) -> str:
    """Extract the primary Solidity contract/interface/library identifier."""
    match = re.search(r"\b(?:contract|interface|library)\s+([A-Za-z_][A-Za-z0-9_]*)", contract_source or "")
    return match.group(1) if match else "UnknownContract"


def build_report(
    job_id: str,
    contract_source: str,
    scan_depth: str,
    findings: List[Dict[str, Any]],
    total_steps: int = 0,
    total_tokens: int = 0,
    total_cost_usd: float = 0.0,
    tools_executed: Optional[List[str]] = None,
    traces: Optional[List[Dict[str, Any]]] = None,
    second_opinion_data: Optional[Dict[str, Any]] = None,
    error_message: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Build a ranked security triage Report conforming strictly to shared/schemas/report.json
    from actual findings returned by the job's tools.
    """
    sorted_findings = sorted(
        findings,
        key=lambda f: (
            SEVERITY_ORDER.get(f.get("severity", "Informational"), 99),
            0 if f.get("verified") else 1,
        ),
    )

    counts = {
        "Critical": 0,
        "High": 0,
        "Medium": 0,
        "Low": 0,
        "Informational": 0,
    }
    verified_count = 0
    raw_score = 0.0

    for f in sorted_findings:
        sev = f.get("severity", "Informational")
        if sev in counts:
            counts[sev] += 1
        raw_score += SEVERITY_WEIGHTS.get(sev, 0.0)
        if f.get("verified"):
            verified_count += 1

    risk_score = min(100.0, round(raw_score, 1)) if sorted_findings else 0.0
    target_contract = extract_target_contract_name(contract_source)
    tools_list = list(dict.fromkeys(tools_executed or []))

    if error_message:
        triage_notes = (
            f"Automated triage stopped early ({error_message}). "
            f"Captured {len(sorted_findings)} finding(s) ({verified_count} verified) across {len(tools_list)} tool(s)."
        )
    elif not sorted_findings:
        triage_notes = (
            f"Automated {scan_depth} triage completed on {target_contract} with 0 findings detected. "
            "Pre-audit automated check only; not a substitute for a manual audit."
        )
    else:
        triage_notes = (
            f"Automated {scan_depth} triage on {target_contract} found {len(sorted_findings)} issue(s): "
            f"{counts['Critical']} Critical, {counts['High']} High, {counts['Medium']} Medium, "
            f"{counts['Low']} Low ({verified_count} verified via Foundry PoC). "
            "Pre-audit automated triage only."
        )

    report: Dict[str, Any] = {
        "job_id": job_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "scan_depth": scan_depth if scan_depth in ("quick", "standard", "deep") else "standard",
        "target_contract": target_contract,
        "summary": {
            "risk_score": risk_score,
            "total_critical": counts["Critical"],
            "total_high": counts["High"],
            "total_medium": counts["Medium"],
            "total_low": counts["Low"],
            "total_informational": counts["Informational"],
            "total_verified": verified_count,
        },
        "findings": sorted_findings,
        "triage_notes": triage_notes,
        "agent_execution_summary": {
            "total_steps": int(total_steps),
            "total_tokens": int(total_tokens),
            "total_cost_usd": round(float(total_cost_usd), 6),
            "tools_executed": tools_list,
            "trace_available": bool(traces),
        },
    }

    if second_opinion_data:
        report["second_opinion"] = {
            "reviewer_address": second_opinion_data.get("reviewer", ""),
            "escrow_id": second_opinion_data.get("escrow_id", ""),
            "consensus_score": float(second_opinion_data.get("consensus_score", 90.0)),
            "notes": f"Reviewer escrow status: {second_opinion_data.get('status', 'bounty_locked')}.",
        }

    return report
