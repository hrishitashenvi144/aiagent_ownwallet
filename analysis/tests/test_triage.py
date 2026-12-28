
from analysis.llm_client import LLMClientError, MockLLMClient
from analysis.triage import triage_findings


def sample_findings():
    return [
        {
            "id": "SLITHER-REENTRANCY-001",
            "title": "Slither: reentrancy-eth",
            "severity": "High",
            "confidence": "High",
            "location": {
                "file": "Vault.sol",
                "function_name": "withdraw",
                "start_line": 10,
                "end_line": 20,
            },
        },
        {
            "id": "SLITHER-LOW-LEVEL-CALLS-001",
            "title": "Slither: low level calls",
            "severity": "Informational",
            "confidence": "High",
            "location": {
                "file": "Vault.sol",
                "function_name": "withdraw",
                "start_line": 10,
                "end_line": 20,
            },
        },
        {
            "id": "SLITHER-SOLC-VERSION-001",
            "title": "Slither: solc version",
            "severity": "Informational",
            "confidence": "High",
            "location": {
                "file": "unknown.sol",
                "function_name": "unknown()",
                "start_line": 1,
                "end_line": 1,
            },
        },
    ]


def test_mock_triage_suppresses_redundant_information():
    findings = sample_findings()

    retained, notes = triage_findings(
        source_code="contract Vault {}",
        findings=findings,
        client=MockLLMClient(),
    )

    retained_ids = [finding["id"] for finding in retained]

    assert "SLITHER-REENTRANCY-001" in retained_ids
    assert "SLITHER-LOW-LEVEL-CALLS-001" not in retained_ids
    assert "SLITHER-SOLC-VERSION-001" in retained_ids
    assert "Suppressed 1" in notes


def test_high_severity_finding_is_never_suppressed():
    class AggressiveClient:
        provider = "test"

        def generate_json(self, system_prompt, user_payload):
            return {
                "decisions": [
                    {
                        "finding_id": finding["id"],
                        "action": "suppress",
                        "confidence": "High",
                        "reason": "Attempted suppression for test.",
                    }
                    for finding in user_payload["findings"]
                ],
                "summary": "Test response.",
            }

    findings = sample_findings()

    retained, _ = triage_findings(
        source_code="contract Vault {}",
        findings=findings,
        client=AggressiveClient(),
    )

    assert any(
        finding["severity"] == "High"
        for finding in retained
    )


def test_empty_findings_returns_empty_result():
    retained, notes = triage_findings(
        source_code="contract Empty {}",
        findings=[],
        client=MockLLMClient(),
    )

    assert retained == []
    assert "No findings" in notes


def test_provider_failure_retains_all_findings():
    class FailingClient:
        provider = "test"

        def generate_json(self, system_prompt, user_payload):
            raise LLMClientError("Simulated provider failure")

    findings = sample_findings()

    retained, notes = triage_findings(
        source_code="contract Vault {}",
        findings=findings,
        client=FailingClient(),
    )

    assert retained == findings
    assert "All static-analysis findings were retained" in notes
