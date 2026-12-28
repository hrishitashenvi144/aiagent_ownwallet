
import argparse
import json
import sys
from pathlib import Path
from typing import Any


def _load_analysis_runner():
    """Load the analysis package when this script runs from the repository root."""
    analysis_source = Path(__file__).resolve().parents[1] / "analysis"
    source_path = str(analysis_source)

    if source_path not in sys.path:
        sys.path.insert(0, source_path)

    from analysis.runner import run_analysis

    return run_analysis


run_analysis = _load_analysis_runner()

DEFAULT_DATASET = (
    Path(__file__).resolve().parent / "datasets" / "sample_contracts"
)

MIN_PRECISION = 0.85
MIN_RECALL = 0.80

# Ground-truth labels for the currently available sample contracts.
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


def resolve_dataset(dataset: str | Path | None) -> Path:
    """Resolve a dataset alias or filesystem path."""
    if dataset is None:
        return DEFAULT_DATASET

    dataset_value = str(dataset)

    if dataset_value.lower() in {"sample", "sample_contracts"}:
        return DEFAULT_DATASET

    return Path(dataset_value).expanduser().resolve()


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
    """Run real analysis and calculate metrics against labelled contracts."""
    dataset_path = resolve_dataset(dataset_dir)

    if not dataset_path.is_dir():
        raise FileNotFoundError(
            f"Benchmark dataset directory not found: {dataset_path}"
        )

    contract_files = sorted(dataset_path.glob("*.sol"))

    if not contract_files:
        raise ValueError(
            f"No Solidity contracts found in {dataset_path}"
        )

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

        predicted_findings = [
            finding
            for finding in report["findings"]
            if finding.get("severity") != "Informational"
        ]

        expected_vulnerabilities = GROUND_TRUTH[contract_path.name]
        matched_indices: set[int] = set()

        true_positives = 0
        false_negatives = 0

        for expected in expected_vulnerabilities:
            match_index = next(
                (
                    index
                    for index, finding in enumerate(predicted_findings)
                    if index not in matched_indices
                    and finding_matches(
                        finding,
                        expected["detectors"],
                    )
                ),
                None,
            )

            if match_index is not None:
                true_positives += 1
                matched_indices.add(match_index)
            else:
                false_negatives += 1

        # Duplicate or unexpected predictions count as false positives.
        false_positives = (
            len(predicted_findings) - len(matched_indices)
        )

        total_tp += true_positives
        total_fp += false_positives
        total_fn += false_negatives

        contract_results.append(
            {
                "contract": contract_path.name,
                "expected_vulnerabilities": len(
                    expected_vulnerabilities
                ),
                "true_positives": true_positives,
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
            "against manually labelled sample contracts. "
            "This small dataset is an initial demonstration, not "
            "a comprehensive security benchmark. Comparative "
            "baseline measurements are not currently implemented."
        ),
    }


def threshold_failures(
    results: dict[str, Any],
    min_precision: float = MIN_PRECISION,
    min_recall: float = MIN_RECALL,
) -> list[str]:
    """Return threshold violations without modifying benchmark results."""
    failures = []

    precision = results["precision_rate"]
    recall = results["recall_rate"]

    if precision < min_precision:
        failures.append(
            f"Precision {precision:.1%} is below "
            f"the required {min_precision:.1%}"
        )

    if recall < min_recall:
        failures.append(
            f"Recall {recall:.1%} is below "
            f"the required {min_recall:.1%}"
        )

    return failures


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Run AuditAgent's labelled Solidity benchmark."
    )

    parser.add_argument(
        "--dataset",
        default="sample",
        help=(
            "Dataset directory or the 'sample' alias. "
            "Every Solidity file must have a ground-truth label."
        ),
    )

    parser.add_argument(
        "--depth",
        "--scan-depth",
        dest="scan_depth",
        choices=("quick", "standard", "deep"),
        default="standard",
        help="Analysis scan depth (default: standard).",
    )

    parser.add_argument(
        "--assert-thresholds",
        action="store_true",
        help="Fail with exit code 1 if precision or recall misses its target.",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        results = run_benchmark(
            dataset_dir=args.dataset,
            scan_depth=args.scan_depth,
        )
    except (FileNotFoundError, ValueError, RuntimeError) as exc:
        print(f"Benchmark failed: {exc}", file=sys.stderr)
        return 1

    print(json.dumps(results, indent=2))

    if args.assert_thresholds:
        failures = threshold_failures(results)

        if failures:
            print(
                "\nBENCHMARK THRESHOLD CHECK FAILED:",
                file=sys.stderr,
            )
            for failure in failures:
                print(f"- {failure}", file=sys.stderr)
            return 1

        print(
            "\nBENCHMARK THRESHOLD CHECK PASSED "
            f"(precision >= {MIN_PRECISION:.0%}, "
            f"recall >= {MIN_RECALL:.0%})."
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
