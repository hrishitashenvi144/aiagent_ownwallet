"""
Integration Tests for Real Containerized Analysis Runner inside Agent Core:
- Verifies Docker (--network none, --read-only, --cpus, --memory) security flags
- Verifies real Slither/Docker scan through Agent Core on TreasuryVault -> reentrancy finding
- Verifies real Slither/Docker scan on clean SafeVault -> 0 findings
- Verifies Docker failure / timeout fails the AgentLoop safely and records error trace (never fakes findings)
- Verifies real Foundry PoC runner verifies SimpleReentrancy and refuses to fake TreasuryVault PoC
"""

import json
import os
from pathlib import Path
from typing import Optional
import jsonschema
import pytest

from agent.llm_client import FakeLLMClient
from agent.loop import AgentLoop, AgentLoopConfig
from agent.reporting import build_report
from agent.tools import (
    create_default_registry,
    real_exploit_poc_runner_handler,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
FINDING_SCHEMA_PATH = REPO_ROOT / "shared" / "schemas" / "finding.json"
REPORT_SCHEMA_PATH = REPO_ROOT / "shared" / "schemas" / "report.json"

TREASURY_VAULT_SOURCE = """// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TreasuryVault {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0, "Empty balance");

        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "Transfer failed");

        balances[msg.sender] = 0;
    }
}
"""

SAFE_VAULT_SOURCE = """// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract SafeVault {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0, "Zero balance");

        balances[msg.sender] = 0;

        (bool success, ) = msg.sender.call{value: amount}("");
        require(success, "Transfer failed");
    }
}
"""

SIMPLE_REENTRANCY_SOURCE = (
    REPO_ROOT / "analysis" / "foundry" / "src" / "SimpleReentrancy.sol"
).read_text(encoding="utf-8")


def _load_report_validator():
    report_schema = json.loads(REPORT_SCHEMA_PATH.read_text(encoding="utf-8"))
    finding_schema = json.loads(FINDING_SCHEMA_PATH.read_text(encoding="utf-8"))
    report_schema["properties"]["findings"]["items"] = finding_schema
    return report_schema, finding_schema


def _real_scanner_backend() -> tuple[Optional[str], str]:
    """Quickly select local Slither or healthy Docker sandbox (3s timeout); return (backend, skip_reason)."""
    import shutil
    import subprocess

    has_slither = bool(shutil.which("slither"))
    requested = os.getenv("ANALYSIS_BACKEND", "").strip().lower()
    if requested == "local":
        return ("local", "") if has_slither else (None, "ANALYSIS_BACKEND=local set, but `slither` CLI not installed locally.")
    if has_slither:
        return "local", ""

    if not shutil.which("docker"):
        return None, "docker CLI and local `slither` CLI unavailable."
    try:
        info = subprocess.run(
            ["docker", "info", "--format", "{{.ServerVersion}}"],
            capture_output=True,
            timeout=3,
            check=False,
        )
        if info.returncode != 0:
            return None, "Docker daemon unreachable (`docker info` failed) and local `slither` CLI not installed."
        img = subprocess.run(
            ["docker", "image", "inspect", os.getenv("AUDITAGENT_ANALYSIS_IMAGE", "auditagent-analysis-sandbox:latest")],
            capture_output=True,
            timeout=3,
            check=False,
        )
        if img.returncode != 0:
            return None, "Docker sandbox image not built and local `slither` CLI not installed."
        return "docker", ""
    except subprocess.TimeoutExpired:
        return None, "Docker daemon timed out (>3s) on `docker info` and local `slither` CLI not installed."
    except Exception as exc:
        return None, f"Docker check failed ({exc}) and local `slither` CLI not installed."


def test_real_docker_command_enforces_network_none_and_limits(monkeypatch):
    """Ensure analysis.runner.run_slither_json invokes Docker with full hardening flags and scrubbed env."""
    import analysis.runner as runner_mod
    from analysis.sandbox import SubprocessResult

    monkeypatch.setenv("ANALYSIS_BACKEND", "docker")
    monkeypatch.setenv("AGENT_SESSION_KEY", "0x" + "9" * 64)
    captured_cmds = []
    captured_envs = []

    def fake_run(cmd, cwd, env, timeout_seconds=180, **kwargs):
        captured_cmds.append(cmd)
        captured_envs.append(env)
        return SubprocessResult(
            returncode=0,
            stdout=json.dumps({"success": True, "error": None, "results": {"detectors": []}}),
            stderr="",
        )

    monkeypatch.setattr(runner_mod, "run_isolated_subprocess", fake_run)
    runner_mod.run_slither_json(SAFE_VAULT_SOURCE)

    assert len(captured_cmds) == 1
    cmd = captured_cmds[0]
    joined = " ".join(cmd)
    assert cmd[0] == "docker"
    assert "--network" in cmd and cmd[cmd.index("--network") + 1] == "none"
    assert "--read-only" in cmd
    assert "--cap-drop ALL" in joined
    assert "--security-opt no-new-privileges" in joined
    assert "--pids-limit" in cmd
    assert "--cpus" in cmd
    assert "--memory" in cmd
    assert any("readonly" in part for part in cmd)
    assert "docker.sock" not in joined
    assert "AGENT_SESSION_KEY" not in captured_envs[0]


def test_docker_unavailable_fails_job_safely_and_records_trace(monkeypatch):
    """Missing Docker or timeout must fail AgentLoop safely, record error in trace, and never invent findings."""
    monkeypatch.setenv("ENV", "production")

    import analysis.runner as runner_mod

    def fail_no_docker(*args, **kwargs):
        raise RuntimeError("Docker executable was not found. Check whether Docker Desktop is installed and running.")

    monkeypatch.setattr(runner_mod, "run_slither_json", fail_no_docker)

    llm = FakeLLMClient(responses=[
        json.dumps({
            "action": "call_tool",
            "tool_name": "stub_analysis",
            "tool_input": {"contract_source": TREASURY_VAULT_SOURCE, "scan_depth": "standard"},
            "rationale": "Run containerized Slither static analysis."
        })
    ])

    registry = create_default_registry()
    loop = AgentLoop(
        job_id="fail-no-docker",
        contract_source=TREASURY_VAULT_SOURCE,
        tool_registry=registry,
        llm_client=llm,
        config=AgentLoopConfig(scan_depth="standard"),
    )
    result = loop.run()

    assert result.status == "failed"
    assert result.final_state == "FAILED"
    assert result.findings == []
    assert "Docker" in (result.error_message or "")

    act_traces = [t for t in result.traces if t["state"] == "ACT" and t.get("tool_call") == "stub_analysis"]
    assert len(act_traces) == 1
    assert act_traces[0]["tool_output"]["status"] == "failed"
    assert "Docker" in act_traces[0]["tool_output"]["error"]


def test_scanner_timeout_fails_job_safely_and_records_trace(monkeypatch):
    """Timeout in containerized Slither must fail the job safely and log to traces."""
    monkeypatch.setenv("ENV", "production")

    import analysis.runner as runner_mod

    def fail_timeout(*args, **kwargs):
        raise TimeoutError("Slither analysis exceeded 180 seconds.")

    monkeypatch.setattr(runner_mod, "run_slither_json", fail_timeout)

    llm = FakeLLMClient(responses=[
        json.dumps({
            "action": "call_tool",
            "tool_name": "stub_analysis",
            "tool_input": {"contract_source": TREASURY_VAULT_SOURCE},
            "rationale": "Run static analysis."
        })
    ])

    loop = AgentLoop(
        job_id="fail-timeout",
        contract_source=TREASURY_VAULT_SOURCE,
        tool_registry=create_default_registry(),
        llm_client=llm,
        config=AgentLoopConfig(scan_depth="quick"),
    )
    result = loop.run()

    assert result.status == "failed"
    assert result.findings == []
    assert "timed out" in (result.error_message or "").lower()
    assert any(
        t.get("tool_call") == "stub_analysis" and (t.get("tool_output") or {}).get("status") == "failed"
        for t in result.traces
    )


def test_real_scan_treasury_vault_and_clean_contract_via_agent(monkeypatch):
    """Run real Slither scans (local or Docker) via Agent Core on TreasuryVault and SafeVault."""
    backend, skip_reason = _real_scanner_backend()
    if backend is None:
        pytest.skip(skip_reason)

    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("ANALYSIS_BACKEND", backend)
    monkeypatch.setenv("AUDITAGENT_LLM_PROVIDER", "mock")

    registry = create_default_registry()

    # 1. Clean contract (SafeVault) yields zero security findings (only Informational notices at most)
    clean_out = registry.call(
        "stub_analysis",
        {"contract_source": SAFE_VAULT_SOURCE, "scan_depth": "quick", "job_id": "real-clean-01"},
    )
    assert clean_out["data"]["analyzer"] in ("slither_local", "slither_docker")
    non_info_clean = [
        f for f in clean_out["data"]["findings"]
        if f.get("severity") != "Informational"
    ]
    assert non_info_clean == []

    # 2. TreasuryVault through full AgentLoop produces reentrancy finding and valid Report schema
    llm = FakeLLMClient(responses=[
        json.dumps({
            "action": "call_tool",
            "tool_name": "stub_analysis",
            "tool_input": {"contract_source": TREASURY_VAULT_SOURCE, "scan_depth": "standard"},
            "rationale": "Execute real containerized Slither scan on TreasuryVault."
        }),
        json.dumps({
            "action": "finish",
            "rationale": "Static scan and verification completed; assemble final report."
        })
    ])

    loop = AgentLoop(
        job_id="real-treasury-vault-01",
        contract_source=TREASURY_VAULT_SOURCE,
        tool_registry=registry,
        llm_client=llm,
        config=AgentLoopConfig(scan_depth="standard"),
    )
    result = loop.run()

    assert result.status == "completed"
    assert len(result.findings) >= 1
    assert any("reentrancy" in (f["title"] + " " + f["id"]).lower() for f in result.findings)

    report = build_report(
        job_id="real-treasury-vault-01",
        contract_source=TREASURY_VAULT_SOURCE,
        scan_depth="standard",
        findings=result.findings,
        total_steps=result.total_steps,
        total_tokens=result.total_tokens,
        total_cost_usd=result.total_cost_usd,
        tools_executed=[e["tool_name"] for e in result.tool_executions],
        traces=result.traces,
        error_message=result.error_message,
    )

    report_schema, finding_schema = _load_report_validator()
    for f in result.findings:
        jsonschema.validate(instance=f, schema=finding_schema)
    jsonschema.validate(instance=report, schema=report_schema)


def test_real_poc_verifier_runs_template_and_does_not_fake_unsupported():
    """Real exploit_poc_runner passes Forge test on SimpleReentrancy and TreasuryVault, never on SafeVault."""
    finding = {
        "id": "SLITHER-REENTRANCY-ETH",
        "title": "Slither: Reentrancy Eth",
        "severity": "High",
        "confidence": "High",
    }

    safe_result = real_exploit_poc_runner_handler({
        "target": "SLITHER-REENTRANCY-ETH",
        "contract_source": SAFE_VAULT_SOURCE,
        "finding": finding,
    })
    assert safe_result["verified"] is False
    assert safe_result["poc_test"] == ""

    treasury_result = real_exploit_poc_runner_handler({
        "target": "SLITHER-REENTRANCY-ETH",
        "contract_source": TREASURY_VAULT_SOURCE,
        "finding": finding,
    })
    assert treasury_result["verified"] is True
    assert treasury_result["poc_test"] == "test/PoCReentrancy.t.sol"

    simple_result = real_exploit_poc_runner_handler({
        "target": "SLITHER-REENTRANCY-ETH",
        "contract_source": SIMPLE_REENTRANCY_SOURCE,
        "finding": finding,
    })
    assert simple_result["verified"] is True
    assert simple_result["poc_test"] == "test/PoCReentrancy.t.sol"


def test_agent_loop_verifies_treasury_vault_and_leaves_safe_vault_unverified(monkeypatch):
    """AgentLoop sets verified=True and confidence=High only when real forge test PoC passes."""
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("ANALYSIS_BACKEND", "local")
    monkeypatch.setenv("AUDITAGENT_LLM_PROVIDER", "mock")

    import analysis.runner as runner_mod

    # Simulate candidate reentrancy detector output so real forge PoC verifier executes on it
    def detector_stub(source_code):
        return {
            "success": True,
            "error": None,
            "results": {
                "detectors": [
                    {
                        "check": "reentrancy-eth",
                        "impact": "High",
                        "confidence": "Medium",
                        "description": "Reentrancy in withdraw()",
                        "elements": [{"name": "withdraw", "source_mapping": {"lines": [10, 18]}}],
                    }
                ]
            },
        }

    monkeypatch.setattr(runner_mod, "run_slither_json", detector_stub)

    registry = create_default_registry()

    def _run_loop(job_id: str, source: str):
        llm = FakeLLMClient(responses=[
            json.dumps({
                "action": "call_tool",
                "tool_name": "stub_analysis",
                "tool_input": {"contract_source": source, "scan_depth": "standard"},
                "rationale": "Run static analysis.",
            }),
            json.dumps({"action": "finish", "rationale": "Done."}),
        ])
        loop = AgentLoop(
            job_id=job_id,
            contract_source=source,
            tool_registry=registry,
            llm_client=llm,
            config=AgentLoopConfig(scan_depth="standard"),
        )
        return loop.run()

    vuln_res = _run_loop("verify-treasury-01", TREASURY_VAULT_SOURCE)
    assert vuln_res.status == "completed"
    high_findings = [f for f in vuln_res.findings if f.get("severity") in ("Critical", "High")]
    assert len(high_findings) >= 1
    assert high_findings[0]["verified"] is True
    assert high_findings[0]["confidence"] == "High"
    assert high_findings[0]["poc_path"] == "test/PoCReentrancy.t.sol"

    safe_res = _run_loop("verify-safevault-01", SAFE_VAULT_SOURCE)
    assert safe_res.status == "completed"
    safe_high = [f for f in safe_res.findings if f.get("severity") in ("Critical", "High")]
    assert len(safe_high) >= 1
    assert safe_high[0]["verified"] is False
    assert safe_high[0]["confidence"] == "Low"
