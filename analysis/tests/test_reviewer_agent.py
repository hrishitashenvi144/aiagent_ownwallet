
from fastapi.testclient import TestClient

from reviewer_agent.app import app

client = TestClient(app)


def valid_finding():
    return {
        "id": "SLITHER-REENTRANCY-001",
        "title": "Reentrancy vulnerability",
        "severity": "High",
        "confidence": "High",
        "location": {
            "file": "Vault.sol",
            "start_line": 10,
            "end_line": 20,
        },
        "evidence": "External call before state update.",
        "explanation": (
            "The external call occurs before the balance is updated, "
            "which may permit recursive execution."
        ),
        "suggested_fix": "Apply checks-effects-interactions.",
        "tool_source": "slither",
    }


def test_health_endpoint():
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["status"] == "healthy"


def test_review_accepts_complete_finding():
    response = client.post(
        "/review",
        json={
            "job_id": "review-test-1",
            "findings": [valid_finding()],
        },
    )

    assert response.status_code == 200
    result = response.json()

    assert result["consensus_score"] == 100
    assert result["accepted_findings"] == 1
    assert result["flagged_findings"] == 0


def test_review_flags_incomplete_finding():
    response = client.post(
        "/review",
        json={
            "job_id": "review-test-2",
            "findings": [
                {
                    "id": "BAD-001",
                    "evidence": "",
                    "explanation": "",
                    "location": {},
                }
            ],
        },
    )

    assert response.status_code == 200
    result = response.json()

    assert result["flagged_findings"] == 1
    assert result["consensus_score"] < 100


def test_review_handles_empty_findings():
    response = client.post(
        "/review",
        json={
            "job_id": "review-test-3",
            "findings": [],
        },
    )

    assert response.status_code == 200
    assert response.json()["consensus_score"] == 0
