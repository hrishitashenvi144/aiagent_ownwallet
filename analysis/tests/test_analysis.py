from analysis.mock_runner import get_mock_report
from analysis.normalizer import FindingsNormalizer
from analysis.runner import run_analysis


def test_mock_report_structure():
    report = get_mock_report(job_id="test-job-42", scan_depth="deep")
    assert report["job_id"] == "test-job-42"
    assert report["scan_depth"] == "deep"
    assert "summary" in report
    assert report["summary"]["risk_score"] > 0
    assert report["summary"]["total_verified"] >= 1
    assert len(report["findings"]) > 0
    assert report["findings"][0]["verified"] is True
    assert "poc_path" in report["findings"][0]

def test_findings_normalizer():
    dummy_slither = {
        "check": "reentrancy-eth",
        "impact": "High",
        "confidence": "High",
        "description": "Reentrancy detected in Vulnerable.withdraw()",
        "elements": [
            {
                "name": "withdraw",
                "source_mapping": {"lines": [20, 25]}
            }
        ]
    }
    normalized = FindingsNormalizer.normalize_slither_issue(dummy_slither)
    assert normalized["tool_source"] == "slither"
    assert normalized["severity"] == "High"
    assert normalized["location"]["start_line"] == 20
    assert normalized["location"]["end_line"] == 25
    assert "verified" in normalized
    assert normalized["verified"] is False

def test_runner_returns_valid_payload(monkeypatch):
    from analysis import runner

    # Mock Slither output so this unit test does not need Docker.
    monkeypatch.setattr(
        runner,
        "run_slither_json",
        lambda source_code: {
            "success": True,
            "error": None,
            "results": {"detectors": []},
        },
    )

    result = run_analysis(
        "pragma solidity ^0.8.20; contract Test {}",
        scan_depth="quick",
        job_id="quick-job",
    )

    assert result["job_id"] == "quick-job"
    assert result["scan_depth"] == "quick"
    assert isinstance(result["findings"], list)

def test_runner_includes_reviewer_opinion(monkeypatch):
    from analysis import runner

    monkeypatch.setattr(
        runner,
        "run_slither_json",
        lambda source_code: {
            "success": True,
            "error": None,
            "results": {"detectors": []},
        },
    )

    monkeypatch.setattr(
        runner,
        "request_reviewer_review",
        lambda job_id, findings: {
            "consensus_score": 100,
            "notes": "Review completed successfully.",
        },
    )

    result = run_analysis(
        "pragma solidity ^0.8.20; contract Test {}",
        scan_depth="quick",
        job_id="review-integration-test",
    )

    assert "second_opinion" in result
    assert result["second_opinion"]["consensus_score"] == 100
    assert result["second_opinion"]["notes"] == (
        "Review completed successfully."
    )


def test_local_analysis_backend_invokes_slither_directly(monkeypatch):
    import json
    import pytest
    from analysis import runner
    from analysis.sandbox import SubprocessResult

    monkeypatch.setenv("ANALYSIS_BACKEND", "local")
    seen_commands = []

    def fake_run(cmd, cwd, env, timeout_seconds=180, **kwargs):
        seen_commands.append(cmd)
        return SubprocessResult(
            returncode=0,
            stdout=json.dumps({"success": True, "error": None, "results": {"detectors": []}}),
            stderr="",
        )

    monkeypatch.setattr(runner, "run_isolated_subprocess", fake_run)
    report = runner.run_analysis(
        "pragma solidity ^0.8.20; contract LocalCheck {}",
        scan_depth="quick",
        job_id="local-backend-test",
    )
    assert report["job_id"] == "local-backend-test"
    assert len(seen_commands) == 1
    assert seen_commands[0][0] == "slither"
    assert "--json" in seen_commands[0]

    monkeypatch.setenv("ANALYSIS_BACKEND", "invalid_mode")
    with pytest.raises(ValueError, match="ANALYSIS_BACKEND"):
        runner.run_slither_json("pragma solidity ^0.8.20; contract BadBackend {}")