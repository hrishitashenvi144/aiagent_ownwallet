"""
AuditAgent Centralized Environment & Deployment Configuration
Reads runtime settings from environment variables with safe fallbacks:
- RPC_URL, CHAIN_ID
- Contract addresses (env vars first, falling back to shared/deployments/base-sepolia.json if present)
- SESSION_KEY (with fallback to legacy SESSION_PRIVATE_KEY)
- Optional LLM API keys (uses FakeLLMClient when missing)
- DB_PATH (with fallback to legacy DATABASE_PATH)
- ALLOWED_ORIGINS (comma-separated CORS origin allowlist)
"""

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional


DEFAULT_RPC_URL = "http://127.0.0.1:8545"
DEFAULT_CHAIN_ID = 84532
DEFAULT_WALLET_ADDRESS = "0x1234567890123456789012345678901234567890"
DEFAULT_USDC_ADDRESS = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
DEFAULT_ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"
DEFAULT_DB_PATH = "auditagent.db"
DEFAULT_ALLOWED_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"]


def parse_allowed_origins(raw: Optional[str]) -> List[str]:
    """Parse comma-separated CORS origins from ALLOWED_ORIGINS."""
    if not raw or not raw.strip():
        return list(DEFAULT_ALLOWED_ORIGINS)
    origins = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return origins or list(DEFAULT_ALLOWED_ORIGINS)


def find_deployments_file() -> Optional[Path]:
    """Locate shared/deployments/base-sepolia.json if present in the workspace or container."""
    override = os.getenv("DEPLOYMENTS_PATH", "").strip()
    candidates = []
    if override:
        candidates.append(Path(override))
    # Monorepo root relative to agent/agent/config.py
    repo_root = Path(__file__).resolve().parent.parent.parent
    candidates.append(repo_root / "shared" / "deployments" / "base-sepolia.json")
    # Current working directory fallback
    candidates.append(Path.cwd() / "shared" / "deployments" / "base-sepolia.json")
    candidates.append(Path.cwd().parent / "shared" / "deployments" / "base-sepolia.json")

    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def _pick_address(data: Dict[str, object], keys: List[str]) -> Optional[str]:
    """Extract the first non-empty string address matching any candidate key."""
    containers = [data]
    for nested_key in ("contracts", "addresses"):
        nested = data.get(nested_key)
        if isinstance(nested, dict):
            containers.append(nested)

    for container in containers:
        for key in keys:
            val = container.get(key)
            if isinstance(val, str):
                cleaned = val.strip()
                if cleaned and cleaned.lower() != DEFAULT_ZERO_ADDRESS:
                    return cleaned
    return None


def load_deployment_addresses(deployments_path: Optional[Path] = None) -> Dict[str, str]:
    """
    Read contract addresses from shared/deployments/base-sepolia.json if present.
    Returns normalized keys: wallet_address, usdc_token, escrow_address, reputation_address.
    """
    target = deployments_path if deployments_path is not None else find_deployments_file()
    if target is None or not target.is_file():
        return {}

    try:
        with open(target, "r", encoding="utf-8") as f:
            raw = json.load(f)
    except Exception:
        return {}

    if not isinstance(raw, dict):
        return {}

    mapping = {
        "wallet_address": _pick_address(
            raw, ["AgentWallet", "agentWallet", "agent_wallet", "wallet", "wallet_address", "AGENT_WALLET_ADDRESS"]
        ),
        "usdc_token": _pick_address(
            raw, ["MockUSDC", "USDC", "usdc", "usdcToken", "usdc_token", "USDC_TOKEN_ADDRESS", "USDC_ADDRESS"]
        ),
        "escrow_address": _pick_address(
            raw, ["Escrow", "escrow", "escrowContract", "escrow_address", "ESCROW_CONTRACT_ADDRESS", "ESCROW_ADDRESS"]
        ),
        "reputation_address": _pick_address(
            raw,
            [
                "ReputationRegistry",
                "reputationRegistry",
                "reputation",
                "reputation_address",
                "REPUTATION_REGISTRY_ADDRESS",
                "REPUTATION_ADDRESS",
            ],
        ),
    }
    return {k: v for k, v in mapping.items() if v}


def get_session_key() -> str:
    """Read session signing key from SESSION_KEY (preferred) or legacy SESSION_PRIVATE_KEY."""
    return (os.getenv("SESSION_KEY") or os.getenv("SESSION_PRIVATE_KEY") or "").strip()


def get_owner_key() -> str:
    """Read owner key from OWNER_PRIVATE_KEY or OWNER_KEY (testnet only)."""
    return (os.getenv("OWNER_PRIVATE_KEY") or os.getenv("OWNER_KEY") or "").strip()


def get_db_path() -> str:
    """Read SQLite path from DB_PATH (preferred) or legacy DATABASE_PATH."""
    return (os.getenv("DB_PATH") or os.getenv("DATABASE_PATH") or DEFAULT_DB_PATH).strip() or DEFAULT_DB_PATH


def _parse_int_env(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_or_deployed(env_names: List[str], deployed: Dict[str, str], deployed_key: str, default: str) -> str:
    for env_name in env_names:
        val = os.getenv(env_name, "").strip()
        if val:
            return val
    return deployed.get(deployed_key, default)


@dataclass
class AgentSettings:
    """Runtime configuration snapshot loaded from environment and optional deployment manifest."""
    env: str = "production"
    port: int = 8000
    rpc_url: str = DEFAULT_RPC_URL
    chain_id: int = DEFAULT_CHAIN_ID
    wallet_address: str = DEFAULT_WALLET_ADDRESS
    usdc_token: str = DEFAULT_USDC_ADDRESS
    escrow_address: str = DEFAULT_ZERO_ADDRESS
    reputation_address: str = DEFAULT_ZERO_ADDRESS
    session_key: str = ""
    owner_private_key: str = ""
    db_path: str = DEFAULT_DB_PATH
    allowed_origins: List[str] = field(default_factory=lambda: list(DEFAULT_ALLOWED_ORIGINS))
    llm_provider: str = ""


def load_settings(deployments_path: Optional[Path] = None) -> AgentSettings:
    """Load AgentSettings from environment variables with shared/deployments fallback."""
    deployed = load_deployment_addresses(deployments_path=deployments_path)

    return AgentSettings(
        env=os.getenv("ENV", "production").strip().lower() or "production",
        port=_parse_int_env("PORT", _parse_int_env("AGENT_PORT", 8000)),
        rpc_url=os.getenv("RPC_URL", DEFAULT_RPC_URL).strip() or DEFAULT_RPC_URL,
        chain_id=_parse_int_env("CHAIN_ID", DEFAULT_CHAIN_ID),
        wallet_address=_env_or_deployed(
            ["AGENT_WALLET_ADDRESS"], deployed, "wallet_address", DEFAULT_WALLET_ADDRESS
        ),
        usdc_token=_env_or_deployed(
            ["USDC_TOKEN_ADDRESS", "USDC_ADDRESS"], deployed, "usdc_token", DEFAULT_USDC_ADDRESS
        ),
        escrow_address=_env_or_deployed(
            ["ESCROW_CONTRACT_ADDRESS", "ESCROW_ADDRESS"], deployed, "escrow_address", DEFAULT_ZERO_ADDRESS
        ),
        reputation_address=_env_or_deployed(
            ["REPUTATION_REGISTRY_ADDRESS", "REPUTATION_ADDRESS"], deployed, "reputation_address", DEFAULT_ZERO_ADDRESS
        ),
        session_key=get_session_key(),
        owner_private_key=get_owner_key(),
        db_path=get_db_path(),
        allowed_origins=parse_allowed_origins(os.getenv("ALLOWED_ORIGINS")),
        llm_provider=os.getenv("LLM_PROVIDER", "").strip().lower(),
    )
