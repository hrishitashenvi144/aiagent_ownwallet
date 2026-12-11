import os
import uuid
import pytest

os.environ["ENV"] = "test"

from fastapi.testclient import TestClient
from agent.main import app

client = TestClient(app)

def test_quote_endpoint():
    response = client.post("/quote", json={
        "contract_source": "pragma solidity ^0.8.20; contract Test {}",
        "scan_depth": "standard"
    })
    assert response.status_code == 200
    data = response.json()
    assert "quote_id" in data
    assert data["price_usdc"] == 15.0
    assert data["scan_depth"] == "standard"
    assert "expires_at" in data

def test_job_x402_payment_required():
    # Attempting to submit job without payment proof must return HTTP 402
    response = client.post("/jobs", json={
        "customer_address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        "contract_source": "pragma solidity ^0.8.20; contract Vulnerable {}",
        "scan_depth": "standard"
    })
    assert response.status_code == 402
    assert response.headers["X-Accept-Token"].startswith("0x")
    assert response.headers["X-Payment-Address"].startswith("0x")
    assert response.headers["X-Required-Amount"] == "15000000"
    
    data = response.json()
    assert data["error"] == "Payment Required"
    assert data["required_amount_usdc"] == 15.0

def test_job_submission_with_payment_proof_and_traces():
    # Submitting with payment proof proceeds to HTTP 201
    fake_tx = "0x" + (uuid.uuid4().hex + uuid.uuid4().hex)[:64]  # valid 66-char tx hash
    response = client.post(
        "/jobs",
        json={
            "customer_address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
            "contract_source": "pragma solidity ^0.8.20; contract Vulnerable {}",
            "scan_depth": "quick"
        },
        headers={"X-Payment-Proof": fake_tx}
    )
    assert response.status_code == 201
    data = response.json()
    assert data["tx_hash"] == fake_tx
    assert data["status"] == "delivered"
    job_id = data["job_id"]

    # Verify report endpoint returns real assembled report from job findings
    report_res = client.get(f"/jobs/{job_id}/report")
    assert report_res.status_code == 200
    report_data = report_res.json()
    assert report_data["target_contract"] == "Vulnerable"
    assert "findings" in report_data
    assert report_data["summary"]["total_verified"] >= 1
    assert report_data["agent_execution_summary"]["trace_available"] is True

    # Verify execution traces contain real loop states
    traces_res = client.get(f"/jobs/{job_id}/traces")
    assert traces_res.status_code == 200
    traces = traces_res.json()
    assert len(traces) >= 2
    states = [t["state"] for t in traces]
    assert "PLAN" in states
    assert any(s in states for s in ("ACT", "COMPLETE"))

    # Verify human approval endpoint
    approval_res = client.post(f"/jobs/{job_id}/approve-action", json={
        "action_id": "act-subagent-01",
        "approved": True,
        "operator_notes": "Approved for testing"
    })
    assert approval_res.status_code == 200
    assert approval_res.json()["status"] == "approved"

def test_agent_status_and_pause():
    status_res = client.get("/agent/status")
    assert status_res.status_code == 200
    assert "wallet_address" in status_res.json()

    # Toggle pause and confirm new jobs are refused with 503
    pause_res = client.post("/owner/pause", json={"paused": True, "signature": "0xownerSig"})
    assert pause_res.status_code == 200
    assert pause_res.json()["is_paused"] is True

    paused_job_res = client.post("/jobs", json={
        "customer_address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        "contract_source": "pragma solidity ^0.8.20; contract PausedCheck {}",
        "scan_depth": "quick"
    })
    assert paused_job_res.status_code == 503

    # Re-enable via /owner/unpause
    unpause_res = client.post("/owner/unpause")
    assert unpause_res.status_code == 200
    assert unpause_res.json()["is_paused"] is False

    resumed_job_res = client.post("/jobs", json={
        "customer_address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        "contract_source": "pragma solidity ^0.8.20; contract ResumedCheck {}",
        "scan_depth": "quick"
    })
    assert resumed_job_res.status_code == 402
