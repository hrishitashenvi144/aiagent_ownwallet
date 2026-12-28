"""
Deployment & Configuration Tests for AuditAgent:
- GET /health endpoint status, RPC reachability, and secret redaction
- Environment variable configuration (RPC_URL, CHAIN_ID, SESSION_KEY, DB_PATH, ALLOWED_ORIGINS)
- Fallback contract address loading from shared/deployments/base-sepolia.json
- Optional LLM keys falling back to FakeLLMClient
- CORS middleware origin allowlist enforcement
- Bundled ABI fallback for standalone Docker builds
"""

import json
import os
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

os.environ["ENV"] = "test"

import agent.main as main_module
from agent.config import (
    load_deployment_addresses,
    load_settings,
    parse_allowed_origins,
)
from agent.database import JobDatabase
from agent.llm_client import FakeLLMClient, create_llm_client, has_live_llm_key
from agent.web3_client import Web3Client


def test_health_endpoint_offline_and_no_secrets(monkeypatch):
    """GET /health returns status ok, rpc_reachable=False when offline, and leaks no secrets."""
    secret_session = "0x" + "1" * 64
    secret_owner = "0x" + "2" * 64
    secret_anthropic = "sk-ant-super-secret-value-12345"
    secret_rpc = "https://base-sepolia.g.alchemy.com/v2/my-secret-alchemy-key"

    monkeypatch.setenv("SESSION_KEY", secret_session)
    monkeypatch.setenv("OWNER_PRIVATE_KEY", secret_owner)
    monkeypatch.setenv("ANTHROPIC_API_KEY", secret_anthropic)
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    monkeypatch.setenv("RPC_URL", secret_rpc)

    offline_client = Web3Client(rpc_url="http://127.0.0.1:9999", chain_id=84532)
    monkeypatch.setattr(main_module, "web3_client", offline_client)

    client = TestClient(main_module.app)
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()

    assert body["status"] == "ok"
    assert body["rpc_reachable"] is False
    assert body["chain_id"] == 84532
    assert body["block_number"] is None
    assert body["llm_mode"] == "fake"
    assert isinstance(body["is_paused"], bool)

    serialized = json.dumps(body)
    for secret in (secret_session, secret_owner, secret_anthropic, "my-secret-alchemy-key", secret_rpc):
        assert secret not in serialized


def test_health_endpoint_online_rpc(monkeypatch):
    """GET /health reports rpc_reachable=True and block_number when RPC responds."""

    class MockEth:
        block_number = 9876543

    class MockW3:
        eth = MockEth()

        @staticmethod
        def is_connected():
            return True

    online_client = Web3Client(rpc_url="http://127.0.0.1:8545", chain_id=84532)
    online_client.w3 = MockW3()
    monkeypatch.setattr(main_module, "web3_client", online_client)

    client = TestClient(main_module.app)
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["rpc_reachable"] is True
    assert body["block_number"] == 9876543


def test_config_reads_env_vars_and_parses_allowed_origins(tmp_path, monkeypatch):
    """load_settings reads RPC_URL, CHAIN_ID, SESSION_KEY, DB_PATH, ALLOWED_ORIGINS cleanly."""
    custom_db = str(tmp_path / "custom.db")
    monkeypatch.setenv("RPC_URL", "https://sepolia.base.org")
    monkeypatch.setenv("CHAIN_ID", "84532")
    monkeypatch.setenv("SESSION_KEY", "0x" + "a" * 64)
    monkeypatch.setenv("DB_PATH", custom_db)
    monkeypatch.setenv(
        "ALLOWED_ORIGINS",
        "https://auditagent.vercel.app/, http://localhost:3000 , https://preview.vercel.app",
    )

    cfg = load_settings(deployments_path=tmp_path / "missing.json")
    assert cfg.rpc_url == "https://sepolia.base.org"
    assert cfg.chain_id == 84532
    assert cfg.session_key == "0x" + "a" * 64
    assert cfg.db_path == custom_db
    assert cfg.allowed_origins == [
        "https://auditagent.vercel.app",
        "http://localhost:3000",
        "https://preview.vercel.app",
    ]

    # Also verify AGENT_SESSION_KEY and DATABASE_PATH take precedence
    monkeypatch.setenv("AGENT_SESSION_KEY", "0x" + "b" * 64)
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "primary.db"))
    cfg2 = load_settings(deployments_path=tmp_path / "missing.json")
    assert cfg2.session_key == "0x" + "b" * 64
    assert cfg2.db_path == str(tmp_path / "primary.db")

    db = JobDatabase()
    assert db.db_path == str(tmp_path / "primary.db")


def test_non_test_env_loads_real_base_sepolia_manifest_and_rpc(monkeypatch):
    """When ENV != test, load_settings loads shared/deployments/base-sepolia.json and Base Sepolia RPC."""
    for var in (
        "RPC_URL",
        "CHAIN_ID",
        "AGENT_WALLET_ADDRESS",
        "USDC_TOKEN_ADDRESS",
        "USDC_ADDRESS",
        "ESCROW_CONTRACT_ADDRESS",
        "ESCROW_ADDRESS",
        "REPUTATION_REGISTRY_ADDRESS",
        "REPUTATION_ADDRESS",
    ):
        monkeypatch.delenv(var, raising=False)

    monkeypatch.setenv("ENV", "production")
    cfg = load_settings()
    assert cfg.rpc_url == "https://sepolia.base.org"
    assert cfg.chain_id == 84532
    assert cfg.usdc_token == "0x03b714eC1D140AfaED2aE0b013277291df9B2Ce2"
    assert cfg.wallet_address == "0xb2d34137895e85A379FD1d3B155619D6a6cb790B"
    assert cfg.escrow_address == "0x931FFaBbf61Eb28040C5C06EE12035dCF32FE710"
    assert cfg.reputation_address == "0x38F99d21A1B285244deF78734a64e8E9ad7602CA"

    # Env override still wins over default RPC
    monkeypatch.setenv("RPC_URL", "https://custom-base-sepolia.example")
    assert load_settings().rpc_url == "https://custom-base-sepolia.example"


def test_test_env_skips_live_manifest_and_uses_local_rpc(monkeypatch):
    """When ENV=test, load_settings avoids live Base Sepolia addresses and uses local Anvil RPC."""
    for var in (
        "RPC_URL",
        "AGENT_WALLET_ADDRESS",
        "USDC_TOKEN_ADDRESS",
        "USDC_ADDRESS",
        "ESCROW_CONTRACT_ADDRESS",
        "REPUTATION_REGISTRY_ADDRESS",
    ):
        monkeypatch.delenv(var, raising=False)

    monkeypatch.setenv("ENV", "test")
    cfg = load_settings()
    assert cfg.rpc_url == "http://127.0.0.1:8545"
    assert cfg.wallet_address != "0xb2d34137895e85A379FD1d3B155619D6a6cb790B"


def test_config_falls_back_to_deployments_json_and_env_overrides(tmp_path, monkeypatch):
    """Contract addresses fall back to shared/deployments/base-sepolia.json when env vars unset."""
    for var in (
        "AGENT_WALLET_ADDRESS",
        "USDC_TOKEN_ADDRESS",
        "USDC_ADDRESS",
        "ESCROW_CONTRACT_ADDRESS",
        "ESCROW_ADDRESS",
        "REPUTATION_REGISTRY_ADDRESS",
        "REPUTATION_ADDRESS",
    ):
        monkeypatch.delenv(var, raising=False)

    dep_file = tmp_path / "base-sepolia.json"
    dep_file.write_text(
        json.dumps({
            "chainId": 84532,
            "contracts": {
                "AgentWallet": "0x1111111111111111111111111111111111111111",
                "MockUSDC": "0x2222222222222222222222222222222222222222",
                "Escrow": "0x3333333333333333333333333333333333333333",
                "ReputationRegistry": "0x4444444444444444444444444444444444444444",
            },
        }),
        encoding="utf-8",
    )

    loaded = load_deployment_addresses(dep_file)
    assert loaded["wallet_address"] == "0x1111111111111111111111111111111111111111"
    assert loaded["usdc_token"] == "0x2222222222222222222222222222222222222222"

    cfg = load_settings(deployments_path=dep_file)
    assert cfg.wallet_address == "0x1111111111111111111111111111111111111111"
    assert cfg.usdc_token == "0x2222222222222222222222222222222222222222"
    assert cfg.escrow_address == "0x3333333333333333333333333333333333333333"
    assert cfg.reputation_address == "0x4444444444444444444444444444444444444444"

    # Explicit env var overrides deployments JSON
    monkeypatch.setenv("AGENT_WALLET_ADDRESS", "0x9999999999999999999999999999999999999999")
    cfg_override = load_settings(deployments_path=dep_file)
    assert cfg_override.wallet_address == "0x9999999999999999999999999999999999999999"


def test_missing_or_placeholder_llm_keys_use_fake_llm(monkeypatch):
    """When LLM keys are absent or placeholders, FakeLLMClient is selected automatically."""
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "your_anthropic_api_key_here")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    assert has_live_llm_key() is False
    client = create_llm_client()
    assert isinstance(client, FakeLLMClient)


def test_cors_middleware_respects_allowed_origins():
    """CORS allows configured origins and omits allow-origin for disallowed origins."""
    origins = parse_allowed_origins("https://auditagent.vercel.app,http://localhost:3000")
    test_app = FastAPI()
    test_app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @test_app.get("/health")
    def _health():
        return {"status": "ok"}

    client = TestClient(test_app)

    allowed = client.get("/health", headers={"Origin": "https://auditagent.vercel.app"})
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "https://auditagent.vercel.app"

    disallowed = client.get("/health", headers={"Origin": "https://evil.example.com"})
    assert disallowed.status_code == 200
    assert disallowed.headers.get("access-control-allow-origin") is None

    # Also verify agent.main.app enforces its configured ALLOWED_ORIGINS
    app_client = TestClient(main_module.app)
    default_allowed_origin = main_module.settings.allowed_origins[0]
    res_allowed = app_client.get("/health", headers={"Origin": default_allowed_origin})
    assert res_allowed.status_code == 200
    assert res_allowed.headers.get("access-control-allow-origin") == default_allowed_origin

    res_blocked = app_client.get("/health", headers={"Origin": "https://untrusted-origin.example"})
    assert res_blocked.status_code == 200
    assert res_blocked.headers.get("access-control-allow-origin") is None


def test_bundled_abi_fallback_exists():
    """Bundled ABIs exist inside agent/agent/abis for standalone Docker builds without ../shared."""
    bundled_dir = Path(main_module.__file__).resolve().parent / "abis"
    client = Web3Client(rpc_url="http://127.0.0.1:9999", abi_dir=str(bundled_dir))
    for contract in ("AgentWallet", "Escrow", "MockUSDC", "ReputationRegistry"):
        abi = client.load_abi(contract)
        assert isinstance(abi, list) and len(abi) > 0
