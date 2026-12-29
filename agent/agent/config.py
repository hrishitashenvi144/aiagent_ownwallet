"""
AuditAgent Centralized Environment & Deployment Configuration
Reads runtime settings from environment variables with safe fallbacks:
- ENV: defaults to "production" (fail-closed, loads shared/deployments/base-sepolia.json)
- RPC_URL, CHAIN_ID: defaults to https://sepolia.base.org (84532) when ENV != "test", or Anvil when ENV == "test"
- Contract addresses: env vars first, falling back to shared/deployments/base-sepolia.json when ENV != "test"
- AGENT_SESSION_KEY (with fallback to SESSION_KEY / SESSION_PRIVATE_KEY)
- Optional LLM API keys (uses FakeLLMClient when missing)
- DATABASE_PATH (with fallback to DB_PATH)
- ALLOWED_ORIGINS (comma-separated CORS origin allowlist)
"""

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional


DEFAULT_BASE_SEPOLIA_RPC_URL = "https://sepolia.base.org"
DEFAULT_TEST_RPC_URL = "http://127.0.0.1:8545"
DEFAULT_RPC_URL = DEFAULT_BASE_SEPOLIA_RPC_URL
DEFAULT_CHAIN_ID = 84532
DEFAULT_WALLET_ADDRESS = "0x1234567890123456789012345678901234567890"
DEFAULT_USDC_ADDRESS = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
DEFAULT_ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"
DEFAULT_DB_PATH = "auditagent.db"
DEFAULT_ALLOWED_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"]


def get_default_rpc_url(env: Optional[str] = None) -> str:
    """Return default RPC URL: local Anvil in ENV=test, Base Sepolia public RPC otherwise."""
    active_env = (env if env is not None else os.getenv("ENV", "production")).strip().lower() or "production"
    return DEFAULT_TEST_RPC_URL if active_env == "test" else DEFAULT_BASE_SEPOLIA_RPC_URL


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


def _load_deployment_manifest(deployments_path: Optional[Path] = None) -> Dict[str, object]:
    """Load raw JSON from shared/deployments/base-sepolia.json if present."""
    target = deployments_path if deployments_path is not None else find_deployments_file()
    if target is None or not target.is_file():
        return {}

    try:
        with open(target, "r", encoding="utf-8") as f:
            raw = json.load(f)
    except Exception:
        return {}

    return raw if isinstance(raw, dict) else {}


def load_deployment_addresses(deployments_path: Optional[Path] = None) -> Dict[str, str]:
    """
    Read contract addresses from shared/deployments/base-sepolia.json if present.
    Returns normalized keys: wallet_address, usdc_token, escrow_address, reputation_address,
    plus optional public metadata owner_address, session_key_address, rpc_url.
    """
    raw = _load_deployment_manifest(deployments_path=deployments_path)
    if not raw:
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
        "owner_address": _pick_address(raw, ["owner", "ownerAddress"]),
        "session_key_address": _pick_address(raw, ["agentSessionKeyAddress", "sessionKeyAddress", "sessionKey"]),
    }

    rpc_val = raw.get("rpcUrl")
    if isinstance(rpc_val, str) and rpc_val.strip():
        mapping["rpc_url"] = rpc_val.strip()

    chain_val = raw.get("chainId")
    if isinstance(chain_val, int) and chain_val > 0:
        mapping["chain_id"] = str(chain_val)

    return {k: v for k, v in mapping.items() if v}


def get_session_key() -> str:
    """Read session signing key from AGENT_SESSION_KEY, SESSION_KEY, or legacy SESSION_PRIVATE_KEY."""
    return (
        os.getenv("AGENT_SESSION_KEY")
        or os.getenv("SESSION_KEY")
        or os.getenv("SESSION_PRIVATE_KEY")
        or ""
    ).strip()


def get_owner_key() -> str:
    """Read owner key from OWNER_PRIVATE_KEY or OWNER_KEY (testnet only)."""
    return (os.getenv("OWNER_PRIVATE_KEY") or os.getenv("OWNER_KEY") or "").strip()


def get_db_path() -> str:
    """Read SQLite path from DATABASE_PATH or DB_PATH."""
    return (os.getenv("DATABASE_PATH") or os.getenv("DB_PATH") or DEFAULT_DB_PATH).strip() or DEFAULT_DB_PATH


def get_agent_env_path() -> Path:
    """Return canonical path to agent/.env independent of process working directory."""
    return Path(__file__).resolve().parent.parent / ".env"


def _strip_inline_comment(val: str) -> str:
    """Strip trailing # comments from unquoted .env values."""
    for idx, ch in enumerate(val):
        if ch == "#" and (idx == 0 or val[idx - 1].isspace()):
            return val[:idx].strip()
    return val.strip()


def load_agent_env(env_path: Optional[Path] = None, force: bool = False) -> Optional[Path]:
    """
    Load key=value pairs from agent/.env into os.environ via setdefault (so shell/host
    environment variables always take precedence). Safe to call from any working directory.
    Skips auto-loading workspace agent/.env during pytest or ENV=test unless an explicit
    env_path or force=True is provided.
    """
    if env_path is None:
        is_test = os.getenv("ENV", "").strip().lower() == "test" or "PYTEST_CURRENT_TEST" in os.environ
        if is_test and not force:
            return None
        target = get_agent_env_path()
    else:
        target = env_path

    if not target.is_file():
        return None

    try:
        content = target.read_text(encoding="utf-8-sig")
    except OSError:
        return None

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue
        key, raw_val = line.split("=", 1)
        key = key.strip()
        if not key:
            continue
        val = raw_val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        else:
            val = _strip_inline_comment(val)
        os.environ.setdefault(key, val)

    return target


def get_llm_provider() -> str:
    """Read normalized LLM provider from LLM_PROVIDER or AUDITAGENT_LLM_PROVIDER."""
    return (
        os.getenv("LLM_PROVIDER")
        or os.getenv("AUDITAGENT_LLM_PROVIDER")
        or ""
    ).strip().lower()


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
    rpc_url: str = DEFAULT_BASE_SEPOLIA_RPC_URL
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
    """
    Load AgentSettings from environment variables (after loading agent/.env if present).
    When ENV != "test" (or when deployments_path is explicitly provided), falls back to
    shared/deployments/base-sepolia.json for contract addresses and Base Sepolia RPC defaults.
    """
    load_agent_env()
    env = os.getenv("ENV", "production").strip().lower() or "production"
    should_load_manifest = deployments_path is not None or env != "test"
    deployed = load_deployment_addresses(deployments_path=deployments_path) if should_load_manifest else {}

    fallback_rpc = deployed.get("rpc_url") or get_default_rpc_url(env)
    rpc_url = os.getenv("RPC_URL", "").strip() or fallback_rpc

    manifest_chain = DEFAULT_CHAIN_ID
    if "chain_id" in deployed:
        try:
            manifest_chain = int(deployed["chain_id"])
        except ValueError:
            manifest_chain = DEFAULT_CHAIN_ID

    return AgentSettings(
        env=env,
        port=_parse_int_env("PORT", _parse_int_env("AGENT_PORT", 8000)),
        rpc_url=rpc_url,
        chain_id=_parse_int_env("CHAIN_ID", manifest_chain),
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
        llm_provider=get_llm_provider(),
    )
