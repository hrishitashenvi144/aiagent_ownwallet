import os
import shutil
import subprocess
from pathlib import Path

import pytest

from benchmarks.runner import run_benchmark


def _docker_sandbox_ready() -> tuple[bool, str]:
    """Quick 3s Docker daemon + sandbox image check so broken/full Docker never hangs tests."""
    if not shutil.which("docker"):
        return False, "docker CLI not found"
    try:
        info = subprocess.run(
            ["docker", "info", "--format", "{{.ServerVersion}}"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        if info.returncode != 0:
            return False, "Docker daemon unreachable or returned error on `docker info`"
        image = os.getenv("AUDITAGENT_ANALYSIS_IMAGE", "auditagent-analysis-sandbox:latest")
        img = subprocess.run(
            ["docker", "image", "inspect", image],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        if img.returncode != 0:
            return False, f"Docker image '{image}' not built"
        return True, "docker ready"
    except subprocess.TimeoutExpired:
        return False, "Docker daemon timed out (>3s) on `docker info`"
    except OSError as exc:
        return False, f"Docker check failed: {exc}"


def test_benchmark_evaluates_labelled_samples(monkeypatch):
    backend = os.getenv("ANALYSIS_BACKEND", "").strip().lower()
    has_local_slither = bool(shutil.which("slither"))

    if backend == "local" or (not backend and has_local_slither):
        if not has_local_slither:
            pytest.skip("ANALYSIS_BACKEND=local set, but `slither` CLI is not installed locally.")
        monkeypatch.setenv("ANALYSIS_BACKEND", "local")
    else:
        docker_ok, docker_reason = _docker_sandbox_ready()
        if not docker_ok:
            if has_local_slither:
                monkeypatch.setenv("ANALYSIS_BACKEND", "local")
            else:
                pytest.skip(f"{docker_reason}; and local `slither` CLI is not installed.")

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
