"""
Tests for Phase 4: Agent Dockerfile, .dockerignore, API rate limiting,
concurrency queueing, wall-clock timeout, body size cap, and secret/path sanitization.
"""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

os.environ["ENV"] = "test"

from agent.main import app, rate_limiter, scan_limiter
from agent.llm_client import FakeLLMClient, generate_structured
from agent.loop import AgentLoop, AgentLoopConfig
from agent.security import sanitize_sensitive_text, sanitize_structure
from agent.tools import ToolDefinition, ToolRegistry

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SIMPLE_CONTRACT = "pragma solidity ^0.8.20; contract Safe { uint256 public x; }"


def test_agent_dockerfile_and_dockerignore_production_hardening():
    dockerfile = (REPO_ROOT / "agent" / "Dockerfile").read_text(encoding="utf-8")
    dockerignore = (REPO_ROOT / ".dockerignore").read_text(encoding="utf-8")

    # Multi-stage slim image with repo-root copy of analysis, agent, shared
    assert "AS builder" in dockerfile
    assert "AS runtime" in dockerfile
    assert "python:3.11-slim" in dockerfile
    assert "COPY analysis/" in dockerfile or "COPY --chown=appuser:appuser analysis/" in dockerfile
    assert "COPY agent/" in dockerfile or "COPY --chown=appuser:appuser agent/" in dockerfile
    assert "COPY --chown=appuser:appuser shared/" in dockerfile
    assert "slither-analyzer==" in dockerfile
    assert "solc-select==" in dockerfile
    assert "0.8.20" in dockerfile
    assert "ANALYSIS_BACKEND=local" in dockerfile
    assert 'PYTHONPATH="/app/agent:/app/analysis"' in dockerfile
    assert "DATABASE_PATH=/app/data/auditagent.db" in dockerfile
    assert "chown appuser:appuser /app" in dockerfile
    assert "USER appuser" in dockerfile
    assert "HEALTHCHECK" in dockerfile
    assert "/health" in dockerfile
    assert "uvicorn agent.main:app" in dockerfile

    for excluded in (".env", ".git", "node_modules", "*.key", "*.db"):
        assert excluded in dockerignore


def test_request_body_size_cap_returns_413():
    client = TestClient(app)
    rate_limiter.reset()

    oversized_source = "pragma solidity ^0.8.20; contract Big { /* " + ("A" * (270 * 1024)) + " */ }"
    resp = client.post(
        "/quote",
        json={"contract_source": oversized_source, "scan_depth": "quick"},
    )
    assert resp.status_code == 413
    body = resp.json()
    assert "size" in body["detail"].lower()


def test_per_ip_rate_limiting_on_quote_and_jobs():
    client = TestClient(app)
    orig_max = rate_limiter.max_requests
    orig_win = rate_limiter.window_seconds
    try:
        rate_limiter.configure(max_requests=2, window_seconds=60)

        r1 = client.post(
            "/quote",
            json={"contract_source": SIMPLE_CONTRACT, "scan_depth": "quick"},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        r2 = client.post(
            "/quote",
            json={"contract_source": SIMPLE_CONTRACT, "scan_depth": "quick"},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        r3 = client.post(
            "/quote",
            json={"contract_source": SIMPLE_CONTRACT, "scan_depth": "quick"},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
        assert "Retry-After" in r3.headers

        # Independent IP still has its own budget
        other_ip = client.post(
            "/jobs",
            json={"customer_address": "0x1234", "contract_source": SIMPLE_CONTRACT, "scan_depth": "quick"},
            headers={"X-Forwarded-For": "203.0.113.11"},
        )
        assert other_ip.status_code == 402  # Not rate limited -> reaches x402 paywall
    finally:
        rate_limiter.configure(max_requests=orig_max, window_seconds=orig_win)


def test_scan_concurrency_limiter_queues_excess_scans(monkeypatch):
    client = TestClient(app)
    orig_conc = scan_limiter.max_concurrent
    orig_timeout = scan_limiter.queue_timeout_seconds
    orig_rl_max = rate_limiter.max_requests
    orig_rl_win = rate_limiter.window_seconds

    try:
        scan_limiter.configure(max_concurrent=1, queue_timeout_seconds=10.0)
        rate_limiter.configure(max_requests=100, window_seconds=60)

        import agent.main as main_mod

        real_run = main_mod.AgentLoop.run

        def slow_run(self):
            time.sleep(0.25)
            return real_run(self)

        monkeypatch.setattr(main_mod.AgentLoop, "run", slow_run)

        def submit_job(idx: int):
            tx_hash = f"0x{os.urandom(32).hex()}"
            return client.post(
                "/jobs",
                json={
                    "customer_address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
                    "contract_source": SIMPLE_CONTRACT,
                    "scan_depth": "quick",
                },
                headers={
                    "X-Payment-Proof": tx_hash,
                    "X-Forwarded-For": f"198.51.100.{idx + 1}",
                },
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(submit_job, 1)
            f2 = pool.submit(submit_job, 2)
            r1 = f1.result(timeout=15)
            r2 = f2.result(timeout=15)

        assert r1.status_code == 201
        assert r2.status_code == 201
        assert scan_limiter.peak_active_count == 1
    finally:
        scan_limiter.configure(max_concurrent=orig_conc, queue_timeout_seconds=orig_timeout)
        rate_limiter.configure(max_requests=orig_rl_max, window_seconds=orig_rl_win)


def test_wall_clock_limit_stops_slow_loop():
    registry = ToolRegistry()

    def slow_tool(_args):
        time.sleep(0.15)
        return {"findings": []}

    registry.register(
        ToolDefinition(
            name="stub_analysis",
            description="Slow simulated tool",
            input_schema={"type": "object"},
            output_schema={"type": "object"},
            cost_estimate=0.01,
            timeout_seconds=5,
            permission="read_only",
            handler=slow_tool,
        )
    )

    llm = FakeLLMClient(
        handler=lambda _p, _s: '{"action":"call_tool","tool_name":"stub_analysis","tool_input":{},"rationale":"scan"}'
    )
    loop = AgentLoop(
        job_id="wall-clock-job",
        contract_source=SIMPLE_CONTRACT,
        tool_registry=registry,
        llm_client=llm,
        config=AgentLoopConfig(max_steps=10, max_wall_clock_seconds=0.10),
    )
    res = loop.run()
    assert res.status == "failed"
    assert res.final_state == "TERMINATE_LIMIT_EXCEEDED"
    assert "wall-clock timeout" in (res.error_message or "").lower()


def test_generic_500_handler_hides_paths_and_secrets(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_super_secret_test_value_99999")
    rate_limiter.reset()

    import agent.main as main_mod

    def boom(*_args, **_kwargs):
        raise RuntimeError(r"C:\Users\secret\db failed with gsk_super_secret_test_value_99999")

    monkeypatch.setattr(main_mod.PricingEngine, "calculate_quote", boom)

    client = TestClient(app, raise_server_exceptions=False)
    resp = client.post("/quote", json={"contract_source": SIMPLE_CONTRACT, "scan_depth": "quick"})
    assert resp.status_code == 500
    assert resp.json() == {"detail": "Internal server error."}
    assert "gsk_super_secret" not in resp.text
    assert "Traceback" not in resp.text
    assert r"C:\Users" not in resp.text


def test_secrets_and_host_paths_are_scrubbed_from_prompts_and_traces(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_prompt_leak_test_123456")
    monkeypatch.setenv("AGENT_SESSION_KEY", "0x" + "f" * 64)

    captured = {}

    class RecordingLLM(FakeLLMClient):
        def generate(self, prompt, system_prompt=None, max_tokens=1000, temperature=0.0):
            captured["prompt"] = prompt
            captured["system_prompt"] = system_prompt
            return super().generate(prompt, system_prompt, max_tokens, temperature)

    llm = RecordingLLM(responses=['{"action": "finish", "rationale": "done"}'])
    schema = {"type": "object", "required": ["action"], "properties": {"action": {"type": "string"}}}
    generate_structured(
        llm=llm,
        prompt="Secret gsk_prompt_leak_test_123456 and key " + ("0x" + "f" * 64),
        schema=schema,
    )
    assert "gsk_prompt_leak_test_123456" not in captured["prompt"]
    assert ("0x" + "f" * 64) not in captured["prompt"]

    scrubbed = sanitize_structure(
        {
            "error": r"Failed at C:\Users\alice\secret\runner.py using gsk_prompt_leak_test_123456",
            "nested": ["/home/alice/project/secret.txt", "safe/relative/PoC.t.sol"],
        },
        redact_paths=True,
    )
    assert "gsk_prompt_leak_test_123456" not in scrubbed["error"]
    assert r"C:\Users" not in scrubbed["error"]
    assert "/home/alice" not in scrubbed["nested"][0]
    assert scrubbed["nested"][1] == "safe/relative/PoC.t.sol"
