"""
Tests for DepthPlanner, PricingEngine, SQLite Agent Memory, StepTrace Persistence,
GET /jobs/{id}/trace, and GET /agent/pnl.
"""

import os
import uuid
import pytest
from fastapi.testclient import TestClient

os.environ["ENV"] = "test"

from agent.database import JobDatabase
from agent.economics import DepthPlanner, PricingEngine, analyze_contract_complexity
from agent.payment_verifier import PaymentVerifier
from agent.web3_client import Web3Client
import agent.main as main_module


SIMPLE_CONTRACT = """
pragma solidity ^0.8.20;
contract Simple {
    uint256 public value;
    function set(uint256 v) external { value = v; }
}
"""

COMPLEX_PROXY_CONTRACT = "\n".join([
    "pragma solidity ^0.8.20;",
    "import '@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol';",
    "contract ComplexProxyVault {",
    "    address public implementation;",
    "    mapping(address => uint256) public balances;",
    "    function deposit() external payable { balances[msg.sender] += msg.value; }",
    "    function upgradeTo(address newImpl) external { implementation = newImpl; }",
    "    function forward(address target, bytes calldata data) external returns (bytes memory) {",
    "        (bool ok, bytes memory ret) = target.delegatecall(data);",
    "        require(ok);",
    "        return ret;",
    "    }",
    "    function payout(address payable to, uint256 amt) external {",
    "        (bool sent, ) = to.call{value: amt}('');",
    "        require(sent);",
    "    }",
    "    function peek(address oracle, bytes calldata q) external view returns (bytes memory) {",
    "        (bool ok, bytes memory res) = oracle.staticcall(q);",
    "        require(ok);",
    "        return res;",
    "    }",
] + [f"    uint256 private _slot{i};" for i in range(70)] + ["}"])


# ---------------------------------------------------------------------------
# 1. Depth Planner & Tier Selection + Spend-or-Skip + 70% Cap
# ---------------------------------------------------------------------------

def test_tier_selection_for_different_payments(tmp_path):
    """DepthPlanner chooses Quick / Standard / Deep based on payment and complexity."""
    db = JobDatabase(db_path=str(tmp_path / "planner.db"))
    planner = DepthPlanner(db=db)

    # Low payment -> Quick regardless of request
    quick_plan = planner.plan(COMPLEX_PROXY_CONTRACT, customer_payment_usd=10.0, requested_depth="deep")
    assert quick_plan.chosen_tier == "quick"
    assert quick_plan.planned_cost_usd <= quick_plan.budget_cap_usd
    assert quick_plan.budget_cap_usd == pytest.approx(7.0)

    # Medium payment -> Standard
    std_plan = planner.plan(COMPLEX_PROXY_CONTRACT, customer_payment_usd=15.0, requested_depth="standard")
    assert std_plan.chosen_tier == "standard"
    assert "exploit_poc_runner" in std_plan.selected_tools
    assert std_plan.planned_cost_usd <= 15.0 * 0.70

    # High payment + complex proxy contract -> Deep (including peer reviewer escrow)
    deep_plan = planner.plan(COMPLEX_PROXY_CONTRACT, customer_payment_usd=30.0, requested_depth="deep")
    assert deep_plan.chosen_tier == "deep"
    assert "subagent_escrow_hire" in deep_plan.selected_tools
    assert "exploit_poc_runner" in deep_plan.selected_tools
    assert deep_plan.planned_cost_usd <= 30.0 * 0.70


def test_spend_or_skip_skips_unprofitable_tools(tmp_path):
    """Spend-or-skip skips tools whose expected value < cost on a trivial contract."""
    db = JobDatabase(db_path=str(tmp_path / "skip.db"))
    planner = DepthPlanner(db=db)

    # Even with $30 payment, trivial 5-line contract shouldn't waste $5 on reviewer escrow or $0.35 on PoC
    plan = planner.plan(SIMPLE_CONTRACT, customer_payment_usd=30.0, requested_depth="deep")
    skipped_names = {item["tool"] for item in plan.skipped_tools}
    assert "subagent_escrow_hire" in skipped_names
    assert "exploit_poc_runner" in skipped_names
    assert plan.planned_cost_usd <= plan.budget_cap_usd


def test_planned_cost_never_exceeds_seventy_percent_cap(tmp_path):
    """Across any payment level, planned_cost <= 70% of customer payment (min 30% margin)."""
    db = JobDatabase(db_path=str(tmp_path / "cap.db"))
    planner = DepthPlanner(db=db)

    for payment in (0.0, 0.001, 5.0, 10.0, 15.0, 30.0, 100.0):
        plan = planner.plan(COMPLEX_PROXY_CONTRACT, customer_payment_usd=payment, requested_depth="deep")
        assert plan.planned_cost_usd <= round(payment * 0.70, 6) + 1e-9
        assert plan.min_margin_usd >= round(payment * 0.30, 6) - 1e-9


# ---------------------------------------------------------------------------
# 2. Memory & Dynamic Pricing Engine
# ---------------------------------------------------------------------------

def test_pricing_changes_after_history_recorded(tmp_path):
    """Recording cost-overrun history in SQLite causes PricingEngine and /quote to raise prices."""
    db_file = str(tmp_path / "pricing_memory.db")
    db = JobDatabase(db_path=db_file)
    pricing = PricingEngine(db=db)

    # Cold start matches baseline $15.00 standard quote
    initial = pricing.calculate_quote(SIMPLE_CONTRACT, scan_depth="standard")
    assert initial.price_usdc == 15.0
    assert initial.history_adjusted is False

    # Record past jobs where actual costs ran well above the $7.50 baseline estimate
    db.record_job_outcome(
        job_id="hist-1",
        scan_depth="standard",
        revenue_usdc=15.0,
        estimated_cost_usd=7.5,
        actual_cost_usd=12.0,
        status="delivered",
    )
    db.record_job_outcome(
        job_id="hist-2",
        scan_depth="standard",
        revenue_usdc=15.0,
        estimated_cost_usd=7.5,
        actual_cost_usd=14.0,
        status="delivered",
    )

    # Simulate process restart with fresh PricingEngine reading same SQLite DB
    restarted_pricing = PricingEngine(db=JobDatabase(db_path=db_file))
    updated = restarted_pricing.calculate_quote(SIMPLE_CONTRACT, scan_depth="standard")
    assert updated.history_adjusted is True
    assert updated.estimated_cost_usd >= 13.0
    assert updated.price_usdc > initial.price_usdc
    assert updated.margin_usd / updated.price_usdc >= 0.30


# ---------------------------------------------------------------------------
# 3. Persisted Step Traces & PnL API Endpoints
# ---------------------------------------------------------------------------

def test_traces_persisted_for_every_step_and_pnl_totals_accurate(tmp_path, monkeypatch):
    """
    Submitting jobs via FastAPI writes every step trace to SQLite, exposes GET /jobs/{id}/trace,
    and updates GET /agent/pnl with exact per-job and total revenue, costs, and profit.
    """
    db_file = str(tmp_path / "e2e_api.db")
    isolated_db = JobDatabase(db_path=db_file)
    offline_w3 = Web3Client(rpc_url="http://127.0.0.1:9999")
    isolated_verifier = PaymentVerifier(web3_client=offline_w3, db=isolated_db)

    monkeypatch.setattr(main_module, "payment_verifier", isolated_verifier)
    monkeypatch.setattr(main_module, "JOBS_DB", {})
    monkeypatch.setattr(main_module, "TRACES_DB", {})

    client = TestClient(main_module.app)

    tx1 = "0x" + (uuid.uuid4().hex + uuid.uuid4().hex)[:64]
    res1 = client.post(
        "/jobs",
        json={
            "customer_address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
            "contract_source": COMPLEX_PROXY_CONTRACT,
            "scan_depth": "standard",
        },
        headers={"X-Payment-Proof": tx1},
    )
    assert res1.status_code == 201
    job1 = res1.json()
    job1_id = job1["job_id"]

    # Check singular /jobs/{id}/trace endpoint reads full trace from SQLite even if TRACES_DB cleared
    main_module.TRACES_DB.clear()
    trace_res = client.get(f"/jobs/{job1_id}/trace")
    assert trace_res.status_code == 200
    traces = trace_res.json()

    states = [t["state"] for t in traces]
    assert "PLAN" in states
    assert "ACT" in states
    assert "OBSERVE" in states
    assert "VERIFY" in states
    assert "REPLAN" in states
    assert "COMPLETE" in states

    # Verify every trace entry contains required fields (input/output/cost/latency/rationale)
    for t in traces:
        assert t["step_number"] >= 1
        assert t["rationale"]
        assert t["cost_usd"] >= 0.0
        assert t["latency_ms"] >= 0
        assert t["tool_input"] is not None or t["tool_output"] is not None

    # Submit a second quick job
    tx2 = "0x" + (uuid.uuid4().hex + uuid.uuid4().hex)[:64]
    res2 = client.post(
        "/jobs",
        json={
            "customer_address": "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
            "contract_source": SIMPLE_CONTRACT,
            "scan_depth": "quick",
        },
        headers={"X-Payment-Proof": tx2},
    )
    assert res2.status_code == 201
    job2_id = res2.json()["job_id"]

    # Verify GET /agent/pnl matches exact SQLite sums
    pnl_res = client.get("/agent/pnl")
    assert pnl_res.status_code == 200
    pnl = pnl_res.json()

    assert pnl["total_jobs"] == 2
    assert len(pnl["jobs"]) == 2
    sum_rev = round(sum(j["revenue_usdc"] for j in pnl["jobs"]), 6)
    sum_cost = round(sum(j["cost_usd"] for j in pnl["jobs"]), 6)
    sum_profit = round(sum(j["profit_usd"] for j in pnl["jobs"]), 6)

    assert pnl["total_revenue_usdc"] == pytest.approx(sum_rev)
    assert pnl["total_cost_usd"] == pytest.approx(sum_cost)
    assert pnl["total_profit_usd"] == pytest.approx(sum_profit)
    assert pnl["total_profit_usd"] == pytest.approx(sum_rev - sum_cost)
    assert pnl["total_revenue_usdc"] >= 25.0  # $15+ standard + $10 quick
    assert {j["job_id"] for j in pnl["jobs"]} == {job1_id, job2_id}
