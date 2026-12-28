from pathlib import Path

from benchmarks.runner import run_benchmark


def test_benchmark_evaluates_labelled_samples():
    sample_dir = Path(__file__).resolve().parent / "datasets" / "sample_contracts"
    results = run_benchmark(sample_dir)

    assert results["contracts_evaluated"] == 3
    assert results["ground_truth_total"] == 2
    assert set(results["contracts"]) == {
        "SimpleReentrancy.sol",
        "UncheckedCall.sol",
        "SafeVault.sol",
    }
    assert results["true_positives"] + results["false_negatives"] == 2
    assert results["false_positives"] >= 0
    assert 0.0 <= results["precision_rate"] <= 1.0
    assert 0.0 <= results["recall_rate"] <= 1.0
    assert 0.0 <= results["f1_score"] <= 1.0

def test_threshold_gate_passes(monkeypatch):
    import benchmarks.runner as runner

    monkeypatch.setattr(
        runner,
        "run_benchmark",
        lambda **kwargs: {
            "precision_rate": 0.90,
            "recall_rate": 0.85,
        },
    )

    assert runner.main(["--dataset", "sample", "--assert-thresholds"]) == 0


def test_threshold_gate_fails_below_required_metrics(monkeypatch):
    import benchmarks.runner as runner

    monkeypatch.setattr(
        runner,
        "run_benchmark",
        lambda **kwargs: {
            "precision_rate": 0.70,
            "recall_rate": 0.60,
        },
    )

    assert runner.main(["--dataset", "sample", "--assert-thresholds"]) == 1