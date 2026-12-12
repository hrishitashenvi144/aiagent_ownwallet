
import pytest

try:
    from analysis.analysis.report_generator import generate_report
    from analysis.analysis.schema_validator import (
        validate_finding,
        validate_report,
    )
except ModuleNotFoundError as exc:
    if exc.name != "analysis.analysis":
        raise
    from analysis.report_generator import generate_report
    from analysis.schema_validator import (
        validate_finding,
        validate_report,
    )


@pytest.fixture
def sample_finding():
    return {
        "id": "TEST-REENTRANCY-001",
        "title": "Reentrancy vulnerability",
        "severity": "High",
        "confidence": "High",
        "location": {
            "file": "contracts/Test.sol",
            "contract_name": "TestVault",
            "function_name": "withdraw()",
            "start_line": 10,
            "end_line": 20,
        },
        "evidence": "External call before state update.",
        "explanation": "The balance is updated after an external call.",
        "suggested_fix": "Apply Checks-Effects-Interactions.",
        "tool_source": "slither",
        "verified": False,
    }


def test_valid_finding_passes(sample_finding):
    assert validate_finding(sample_finding) is True


def test_invalid_finding_severity_fails(sample_finding):
    sample_finding["severity"] = "Severe"

    with pytest.raises(ValueError, match="severity"):
        validate_finding(sample_finding)


def test_valid_report_passes(sample_finding):
    report = generate_report(
        job_id="schema-test-001",
        scan_depth="standard",
        source_code="pragma solidity ^0.8.20; contract TestVault {}",
        findings=[sample_finding],
    )

    assert validate_report(report) is True


def test_invalid_report_depth_fails(sample_finding):
    report = generate_report(
        job_id="schema-test-002",
        scan_depth="standard",
        source_code="pragma solidity ^0.8.20; contract TestVault {}",
        findings=[sample_finding],
    )

    report["scan_depth"] = "extreme"

    with pytest.raises(ValueError, match="scan_depth"):
        validate_report(report)


def test_empty_findings_is_valid():
    report = generate_report(
        job_id="schema-test-003",
        scan_depth="quick",
        source_code="pragma solidity ^0.8.20; contract SafeVault {}",
        findings=[],
    )

    assert validate_report(report) is True
