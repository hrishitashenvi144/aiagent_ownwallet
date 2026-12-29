"""
Phase 1 Tests: Groq Provider, Model Routing, Retries, Safe Fallback & Secret Redaction.
"""

import json
import logging
import os

os.environ["ENV"] = "test"

import httpx
from fastapi.testclient import TestClient

from agent import config
from agent.config import get_agent_env_path, load_agent_env, load_settings
from agent.main import app

from agent.llm_client import (
    DEFAULT_GROQ_CHEAP_MODEL,
    DEFAULT_GROQ_STRONG_MODEL,
    FakeLLMClient,
    GroqLLMClient,
    ModelRouter,
    ModelRoutingConfig,
    create_llm_client,
    generate_structured,
    has_live_llm_key,
)
from agent.loop import AgentLoop, AgentLoopConfig, PLAN_SCHEMA


def test_groq_falls_back_to_fake_when_key_missing_or_placeholder(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    assert has_live_llm_key() is False
    assert isinstance(create_llm_client(), FakeLLMClient)

    monkeypatch.setenv("GROQ_API_KEY", "your_groq_api_key_here")
    assert has_live_llm_key() is False
    assert isinstance(create_llm_client(), FakeLLMClient)


def test_groq_model_routing_defaults_and_overrides(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test_not_a_real_secret_key_12345")
    monkeypatch.delenv("CHEAP_LLM_MODEL", raising=False)
    monkeypatch.delenv("STRONG_LLM_MODEL", raising=False)

    assert has_live_llm_key() is True
    router = ModelRouter(ModelRoutingConfig.from_env())

    tier_triage, cheap_client, cheap_name = router.route("triage")
    tier_exploit, strong_client, strong_name = router.route("exploit_synthesis")

    assert tier_triage == "cheap"
    assert tier_exploit == "strong"
    assert isinstance(cheap_client, GroqLLMClient)
    assert isinstance(strong_client, GroqLLMClient)
    assert cheap_name == DEFAULT_GROQ_CHEAP_MODEL
    assert strong_name == DEFAULT_GROQ_STRONG_MODEL
    assert cheap_client.base_url == "https://api.groq.com/openai/v1"

    monkeypatch.setenv("CHEAP_LLM_MODEL", "llama-3.1-8b-instant")
    monkeypatch.setenv("STRONG_LLM_MODEL", "qwen/qwen3-32b")
    custom_router = ModelRouter(ModelRoutingConfig.from_env())
    assert custom_router.route("triage")[2] == "llama-3.1-8b-instant"
    assert custom_router.route("exploit_synthesis")[2] == "qwen/qwen3-32b"


def test_groq_retries_rate_limit_and_validates_schema(monkeypatch):
    fake_secret = "gsk_super_secret_never_log_me_999"
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", fake_secret)

    calls = []

    def fake_post(url, headers=None, json=None, timeout=None):
        req = httpx.Request("POST", url)
        calls.append({"url": url, "headers": headers, "json": json})
        if len(calls) == 1:
            return httpx.Response(429, json={"error": {"message": "rate limit exceeded"}}, request=req)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"action": "finish", "rationale": "Verified via Groq retry."}'
                        }
                    }
                ],
                "usage": {"prompt_tokens": 100, "completion_tokens": 25},
            },
            request=req,
        )

    monkeypatch.setattr(httpx, "post", fake_post)

    client = GroqLLMClient(api_key=fake_secret, retry_backoff_seconds=0.0)
    data, tokens, _cost = generate_structured(
        llm=client,
        prompt="Plan next step",
        schema=PLAN_SCHEMA,
        max_retries=2,
    )

    assert len(calls) == 2
    assert calls[0]["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert data["action"] == "finish"
    assert tokens == 125


def test_groq_failure_falls_back_safely_without_leaking_keys(monkeypatch, caplog):
    fake_secret = "gsk_leak_guard_secret_token_abcdef"
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", fake_secret)

    def always_rate_limited(url, headers=None, json=None, timeout=None):
        return httpx.Response(429, json={"error": {"message": "rate limit"}})

    monkeypatch.setattr(httpx, "post", always_rate_limited)

    client = GroqLLMClient(api_key=fake_secret, max_http_retries=1, retry_backoff_seconds=0.0)
    with caplog.at_level(logging.WARNING):
        loop = AgentLoop(
            job_id="groq-fallback-job",
            contract_source="pragma solidity ^0.8.20; contract Test {}",
            llm_client=client,
            config=AgentLoopConfig(max_steps=4),
        )
        result = loop.run()

    assert result.status == "completed"
    assert any(t.get("tool_call") == "stub_analysis" for t in result.traces)

    combined_traces = json.dumps(result.traces)
    assert fake_secret not in combined_traces
    assert fake_secret not in caplog.text


def test_env_loader_and_auditagent_provider_alias_independent_of_cwd(tmp_path, monkeypatch):
    # Canonical agent/.env path points inside agent/ regardless of cwd
    other_dir = tmp_path / "elsewhere"
    other_dir.mkdir()
    monkeypatch.chdir(other_dir)
    expected_env = get_agent_env_path()
    assert expected_env.name == ".env"
    assert expected_env.parent.name == "agent"

    fake_env_file = tmp_path / "custom_agent.env"
    fake_secret = "gsk_loaded_from_custom_dotenv_987654"
    fake_env_file.write_text(
        f'AUDITAGENT_LLM_PROVIDER="groq"\n'
        f"GROQ_API_KEY={fake_secret}\n",
        encoding="utf-8",
    )

    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.delenv("AUDITAGENT_LLM_PROVIDER", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)

    loaded = load_agent_env(env_path=fake_env_file)
    assert loaded == fake_env_file

    # Also verify default env_path=None resolution via get_agent_env_path()
    monkeypatch.delenv("AUDITAGENT_LLM_PROVIDER", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.setattr(config, "get_agent_env_path", lambda: fake_env_file)
    assert load_agent_env(force=True) == fake_env_file

    cfg = load_settings(deployments_path=tmp_path / "missing.json")
    assert cfg.llm_provider == "groq"
    assert has_live_llm_key() is True
    assert isinstance(create_llm_client(), GroqLLMClient)


def test_health_reports_groq_llm_mode_and_key_presence_without_secret(monkeypatch):
    client = TestClient(app)
    secret_val = "gsk_health_probe_secret_value_abc"

    # 1. Both GROQ_API_KEY and provider set (via AUDITAGENT_LLM_PROVIDER) -> llm_mode "groq"
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.setenv("AUDITAGENT_LLM_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", secret_val)

    resp_groq = client.get("/health")
    assert resp_groq.status_code == 200
    body_groq = resp_groq.json()
    assert body_groq["llm_mode"] == "groq"
    assert body_groq["groq_key_present"] is True
    assert secret_val not in resp_groq.text

    # 2. Placeholder or missing key -> llm_mode "fake" and groq_key_present False
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "your_groq_api_key_here")
    resp_fake = client.get("/health")
    assert resp_fake.status_code == 200
    body_fake = resp_fake.json()
    assert body_fake["llm_mode"] == "fake"
    assert body_fake["groq_key_present"] is False

    # 3. Explicitly forced fake provider -> llm_mode "fake" even if key env exists
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    monkeypatch.setenv("GROQ_API_KEY", secret_val)
    resp_forced = client.get("/health")
    assert resp_forced.status_code == 200
    assert resp_forced.json()["llm_mode"] == "fake"
    assert resp_forced.json()["groq_key_present"] is True
    assert secret_val not in resp_forced.text
