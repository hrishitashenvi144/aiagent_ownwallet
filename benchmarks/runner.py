import json
from pathlib import Path
from typing import Any


def _load_analysis_runner():
    """Load the analysis package when this script runs from the repo root."""
    import sys

    analysis_source = Path(__file__).resolve().parents[1] / "analysis"
    source_path = str(analysis_source)

    if source_path not in sys.path:
        sys.path.insert(0, source_path)

    from analysis.runner import run_analysis

    return run_analysis


run_analysis = _load_analysis_runner()

# Ground-truth labels for our currently available sample contracts.
# Detector names are matched against the IDs, titles and descriptions
# returned by Slither through the analysis pipeline.
GROUND_TRUTH = {
    "SimpleReentrancy.sol": [
        {
            "name": "reentrancy",
            "detectors": ["reentrancy-eth"],
        }
    ],
    "UncheckedCall.sol": [
        {
            "name": "unchecked low-level call",
            "detectors": ["unchecked-lowlevel"],
        }
    ],
    "SafeVault.sol": [],
}


def finding_matches(
    finding: dict[str, Any],
    detector_patterns: list[str],
) -> bool:
    """Check whether a finding matches an expected Slither detector."""
    searchable_text = " ".join(
        str(finding.get(field, ""))
        for field in ("id", "title", "evidence", "explanation")
    ).lower()

    return any(
        pattern.lower() in searchable_text
        for pattern in detector_patterns
    )


def run_benchmark(
    dataset_dir: str | Path | None = None,
    scan_depth: str = "standard",
) -> dict[str, Any]:
    """Run real analysis and calculate benchmark metrics."""

    if dataset_dir is None:
        dataset_dir = (
            Path(__file__).resolve().parent
            / "datasets"
            / "sample_contracts"
        )

    dataset_path = Path(dataset_dir)

    if not dataset_path.is_dir():
        raise FileNotFoundError(
            f"Benchmark dataset directory not found: {dataset_path}"
        )

    contract_files = sorted(dataset_path.glob("*.sol"))

    if not contract_files:
        raise ValueError(f"No Solidity contracts found in {dataset_path}")

    unknown_contracts = [
        path.name
        for path in contract_files
        if path.name not in GROUND_TRUTH
    ]

    if unknown_contracts:
        raise ValueError(
            "Missing ground-truth labels for: "
            + ", ".join(unknown_contracts)
        )

    total_tp = 0
    total_fp = 0
    total_fn = 0
    contract_results = []

    for contract_path in contract_files:
        source_code = contract_path.read_text(encoding="utf-8-sig")

        report = run_analysis(
            source_code=source_code,
            scan_depth=scan_depth,
            job_id=f"benchmark-{contract_path.stem}",
        )

        # Informational warnings are not counted as vulnerability predictions.
        predicted_findings = [
            finding
            for finding in report["findings"]
            if finding.get("severity") != "Informational"
        ]

        expected_vulnerabilities = GROUND_TRUTH[contract_path.name]
        matched_indices = set()

        true_positives = 0
        false_negatives = 0

        for expected in expected_vulnerabilities:
            matches = [
                index
                for index, finding in enumerate(predicted_findings)
                if index not in matched_indices
                and finding_matches(finding, expected["detectors"])
            ]

            if matches:
                true_positives += 1
                matched_indices.update(matches)
            else:
                false_negatives += 1

        false_positives = (
            len(predicted_findings) - len(matched_indices)
        )

        total_tp += true_positives
        total_fp += false_positives
        total_fn += false_negatives

        contract_results.append(
            {
                "contract": contract_path.name,
                "expected_vulnerabilities": len(expected_vulnerabilities),
                "detected_vulnerabilities": true_positives,
                "false_positives": false_positives,
                "missed_vulnerabilities": false_negatives,
            }
        )

    precision = (
        total_tp / (total_tp + total_fp)
        if total_tp + total_fp
        else 0.0
    )

    recall = (
        total_tp / (total_tp + total_fn)
        if total_tp + total_fn
        else 0.0
    )

    f1_score = (
        2 * precision * recall / (precision + recall)
        if precision + recall
        else 0.0
    )

    return {
        "contracts_evaluated": len(contract_files),
        "detected_vulnerabilities": total_tp,
        "ground_truth_total": total_tp + total_fn,
        "true_positives": total_tp,
        "false_positives": total_fp,
        "false_negatives": total_fn,
        "precision_rate": round(precision, 4),
        "recall_rate": round(recall, 4),
        "f1_score": round(f1_score, 4),
        "contracts": [path.name for path in contract_files],
        "contract_results": contract_results,
        "evaluation_note": (
            "Metrics are calculated from actual analyzer findings "
            "against the manually labelled sample contracts. "
            "This small dataset is an initial demonstration, not "
            "a comprehensive security benchmark."
        ),
    }


if __name__ == "__main__":
    results = run_benchmark()
    print(json.dumps(results, indent=2))