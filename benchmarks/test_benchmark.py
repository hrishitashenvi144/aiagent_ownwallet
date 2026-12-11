
from benchmarks import runner


def test_benchmark_calculates_real_metrics(monkeypatch, tmp_path):
    # Create sample contracts expected by the benchmark ground truth.
    (tmp_path / "SimpleReentrancy.sol").write_text(
        "contract SimpleReentrancy {}",
        encoding="utf-8",
    )

    (tmp_path / "UncheckedCall.sol").write_text(
        "contract UncheckedCall {}",
        encoding="utf-8",
    )

    # Mock the analyzer to test metric calculations independently of Docker.
    def fake_run_analysis(source_code, scan_depth, job_id):
        if "SimpleReentrancy" in source_code:
            findings = [
                {
                    "id": "SLITHER-REENTRANCY-ETH",
                    "title": "Slither: reentrancy-eth",
                    "severity": "High",
                }
            ]
        else:
            # Deliberately unexpected finding.
            findings = [
                {
                    "id": "SLITHER-UNEXPECTED",
                    "title": "Unexpected detector",
                    "severity": "Low",
                }
            ]

        return {
            "job_id": job_id,
            "scan_depth": scan_depth,
            "findings": findings,
        }

    monkeypatch.setattr(
        runner,
        "run_analysis",
        fake_run_analysis,
    )

    results = runner.run_benchmark(
        dataset_dir=tmp_path,
        scan_depth="quick",
    )

    assert results["contracts_evaluated"] == 2
    assert results["true_positives"] == 1
    assert results["false_positives"] == 1
    assert results["false_negatives"] == 1

    assert results["precision_rate"] == 0.5
    assert results["recall_rate"] == 0.5
    assert results["f1_score"] == 0.5
