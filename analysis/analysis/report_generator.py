
import re
from datetime import datetime, timezone
from typing import Any

# Provisional scoring weights.
# These are implementation choices, not weights specified
# by the team's interface documentation.
SEVERITY_WEIGHTS = {
    "Critical": 40,
    "High": 25,
    "Medium": 15,
    "Low": 5,
    "Informational": 0,
}


def extract_contract_name(source_code: str) -> str:
    """Extract the first Solidity contract declaration."""

    match = re.search(
        r"\b(?:abstract\s+)?contract\s+([A-Za-z_]\w*)",
        source_code,
    )

    return match.group(1) if match else "UnknownContract"


def generate_report(
    job_id: str,
    scan_depth: str,
    source_code: str,
    findings: list[dict[str, Any]],
) -> dict[str, Any]:
    """Generate a standardized AuditAgent security report."""

    if scan_depth not in ("quick", "standard", "deep"):
        raise ValueError(
            f"Invalid scan depth: {scan_depth}"
        )

    if not isinstance(findings, list):
        raise TypeError("Findings must be a list.")

    severity_counts = {
        severity: 0
        for severity in SEVERITY_WEIGHTS
    }

    risk_score = 0

    for finding in findings:
        severity = finding.get("severity")

        if severity not in severity_counts:
            raise ValueError(
                f"Unsupported finding severity: {severity}"
            )

        severity_counts[severity] += 1
        risk_score += SEVERITY_WEIGHTS[severity]

    risk_score = min(100, risk_score)

    contract_name = extract_contract_name(source_code)

    triage_notes = (
        f"Static analysis completed for {contract_name}. "
        f"Total findings: {len(findings)}. "
        "These are raw static-analysis results. "
        "LLM triage and independent reviewer verification "
        "have not yet been performed."
    )

    return {
        "job_id": job_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "scan_depth": scan_depth,
        "target_contract": contract_name,
        "summary": {
            "risk_score": float(risk_score),
            "total_critical": severity_counts["Critical"],
            "total_high": severity_counts["High"],
            "total_medium": severity_counts["Medium"],
            "total_low": severity_counts["Low"],
            "total_informational": severity_counts["Informational"],
        },
        "findings": findings,
        "triage_notes": triage_notes,
    }
