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
