from __future__ import annotations

import html
import json
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

from benchmarks.runner import run_benchmark

RESULTS_DIR = Path(__file__).resolve().parent / "results"


def make_metrics_svg(metrics: dict) -> str:
    width, height = 760, 330
    left, right = 180, 55
    plot_width = width - left - right
    values = [
        ("Precision", metrics["precision_rate"]),
        ("Recall", metrics["recall_rate"]),
        ("F1 score", metrics["f1_score"]),
    ]

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<text x="25" y="32" font-size="20" font-family="Arial" font-weight="bold" fill="#172554">Detection metrics</text>',
    ]

    for tick in (0, 25, 50, 75, 100):
        x = left + plot_width * tick / 100
        parts.append(
            f'<line x1="{x:.1f}" y1="55" x2="{x:.1f}" y2="270" stroke="#d1d5db"/>'
        )
        parts.append(
            f'<text x="{x:.1f}" y="292" text-anchor="middle" font-size="12" font-family="Arial" fill="#374151">{tick}%</text>'
        )

    for index, (label, value) in enumerate(values):
        y = 85 + index * 68
        percent = max(0.0, min(1.0, float(value))) * 100
        bar_width = plot_width * percent / 100
        parts.append(
            f'<text x="25" y="{y + 18}" font-size="15" font-family="Arial" fill="#111827">{html.escape(label)}</text>'
        )
        parts.append(
            f'<rect x="{left}" y="{y}" width="{plot_width}" height="28" rx="4" fill="#e5e7eb"/>'
        )
        parts.append(
            f'<rect x="{left}" y="{y}" width="{bar_width:.1f}" height="28" rx="4" fill="#2563eb"/>'
        )
        parts.append(
            f'<text x="{left + bar_width + 8:.1f}" y="{y + 19}" font-size="13" font-family="Arial" fill="#111827">{percent:.1f}%</text>'
        )

    parts.append("</svg>")
    return "\n".join(parts)


def make_contract_svg(contract_results: list[dict]) -> str:
    width = 850
    height = max(210, 100 + len(contract_results) * 105)
    left, right = 245, 55
    plot_width = width - left - right

    maximum = max(
        1,
        *[
            max(
                item["detected_vulnerabilities"],
                item["false_positives"],
                item["missed_vulnerabilities"],
            )
            for item in contract_results
        ],
    )

    series = [
        ("TP", "detected_vulnerabilities", "#2563eb"),
        ("FP", "false_positives", "#dc2626"),
        ("FN", "missed_vulnerabilities", "#d97706"),
    ]

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<text x="25" y="32" font-size="20" font-family="Arial" font-weight="bold" fill="#172554">Per-contract results</text>',
    ]

    for index, item in enumerate(contract_results):
        base_y = 65 + index * 105
        name = html.escape(str(item["contract"]))
        parts.append(
            f'<text x="25" y="{base_y + 13}" font-size="14" font-family="Arial" font-weight="bold" fill="#111827">{name}</text>'
        )

        for series_index, (label, key, color) in enumerate(series):
            y = base_y + 22 + series_index * 23
            value = int(item[key])
            bar_width = plot_width * value / maximum
            parts.append(
                f'<text x="195" y="{y + 13}" font-size="12" font-family="Arial" fill="#374151">{label}</text>'
            )
            parts.append(
                f'<rect x="{left}" y="{y}" width="{max(bar_width, 1):.1f}" height="16" rx="3" fill="{color}"/>'
            )
            parts.append(
                f'<text x="{left + bar_width + 7:.1f}" y="{y + 13}" font-size="12" font-family="Arial" fill="#111827">{value}</text>'
            )

    parts.append("</svg>")
    return "\n".join(parts)


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    started = perf_counter()
    metrics = run_benchmark()
    elapsed = perf_counter() - started

    generated_at = datetime.now(timezone.utc).isoformat()
    contract_count = metrics["contracts_evaluated"]
    average_seconds = elapsed / contract_count if contract_count else 0.0

    payload = {
        "generated_at_utc": generated_at,
        "execution_time_seconds": round(elapsed, 3),
        "average_seconds_per_contract": round(average_seconds, 3),
        "benchmark": metrics,
        "limitations": [
            "This is a small, manually labelled demonstration dataset.",
            "Results must not be generalized to unseen smart contracts.",
            "False-positive reduction is not calculated because a separately measured raw-static baseline is not available.",
            "This run does not constitute a live LLM evaluation.",
            "Aderyn compatibility is tested with SARIF fixtures; Aderyn itself is not executed.",
        ],
    }

    json_path = RESULTS_DIR / "benchmark_results.json"
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    metrics_svg = RESULTS_DIR / "metrics.svg"
    metrics_svg.write_text(make_metrics_svg(metrics), encoding="utf-8")

    contracts_svg = RESULTS_DIR / "contract_results.svg"
    contracts_svg.write_text(
        make_contract_svg(metrics["contract_results"]),
        encoding="utf-8",
    )

    rows = []
    for item in metrics["contract_results"]:
        rows.append(
            "| {contract} | {expected} | {tp} | {fp} | {fn} |".format(
                contract=item["contract"],
                expected=item["expected_vulnerabilities"],
                tp=item["detected_vulnerabilities"],
                fp=item["false_positives"],
                fn=item["missed_vulnerabilities"],
            )
        )

    report = f"""# AuditAgent Benchmark Evaluation

**Generated (UTC):** {generated_at}

## Dataset scope

- Contracts evaluated: **{contract_count}**
- Ground-truth vulnerabilities: **{metrics["ground_truth_total"]}**
- Dataset: `benchmarks/datasets/sample_contracts/`

This is a small demonstration dataset containing two labelled vulnerable samples and one clean negative control. It is not a comprehensive security benchmark.

## Measured detection results

| Metric | Result |
|---|---:|
| True positives | {metrics["true_positives"]} |
| False positives | {metrics["false_positives"]} |
| False negatives | {metrics["false_negatives"]} |
| Precision | {metrics["precision_rate"]:.4f} |
| Recall | {metrics["recall_rate"]:.4f} |
| F1 score | {metrics["f1_score"]:.4f} |

## Per-contract results

| Contract | Expected | TP | FP | FN |
|---|---:|---:|---:|---:|
{chr(10).join(rows)}

## Execution time

- Total benchmark runtime: **{elapsed:.3f} seconds**
- Average runtime per contract: **{average_seconds:.3f} seconds**

Runtime includes Docker and analyzer overhead on this machine. It is not a tier-specific latency benchmark.

## Charts

![Detection metrics](metrics.svg)

![Per-contract results](contract_results.svg)

## Limitations

- Results apply only to the included, manually labelled sample contracts.
- False-positive reduction is not reported because a separate raw-static baseline has not been measured.
- This run is not a live LLM evaluation.
- Aderyn SARIF compatibility is unit-tested; the retired Aderyn analyzer is not executed.
- The Foundry PoC is tested separately and is a deterministic offline template, not LLM-generated code.

These results are intended for an initial engineering demonstration, not a claim of production-grade audit accuracy.
"""

    report_path = RESULTS_DIR / "EVALUATION.md"
    report_path.write_text(report, encoding="utf-8")

    print("\nBenchmark evaluation saved:")
    print(json_path)
    print(report_path)
    print(metrics_svg)
    print(contracts_svg)
    print("\nMeasured summary:")
    print(json.dumps({
        "contracts_evaluated": contract_count,
        "true_positives": metrics["true_positives"],
        "false_positives": metrics["false_positives"],
        "false_negatives": metrics["false_negatives"],
        "precision": metrics["precision_rate"],
        "recall": metrics["recall_rate"],
        "f1": metrics["f1_score"],
        "elapsed_seconds": round(elapsed, 3),
    }, indent=2))


if __name__ == "__main__":
    main()
