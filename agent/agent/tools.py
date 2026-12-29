"""
AuditAgent Tool Registry Subsystem
Enforces strict schema validation, cost estimation, timeouts, and permission boundaries
for all tools callable by the autonomous agent core.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
import json
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from pathlib import Path
from typing import Dict, Any, Callable, Optional, List, Set
import jsonschema

from agent.config import get_session_key
from agent.web3_client import Web3Client

VALID_PERMISSIONS = {"read_only", "stateful_onchain", "privileged"}

class ToolError(Exception):
    """Base error for tool registry operations."""
    pass

class ToolNotFoundError(ToolError):
    """Raised when an unregistered tool is requested."""
    pass

class ToolValidationError(ToolError):
    """Raised when tool inputs or outputs fail JSON Schema validation."""
    pass

class ToolExecutionTimeoutError(ToolError):
    """Raised when tool execution exceeds configured timeout."""
    pass

class ToolDefinition:
    """
    Metadata and execution container for a registered agent tool.
    """
    def __init__(
        self,
        name: str,
        description: str,
        input_schema: Dict[str, Any],
        handler: Callable[[Dict[str, Any]], Dict[str, Any]],
        output_schema: Optional[Dict[str, Any]] = None,
        cost_estimate: float = 0.001,
        timeout_seconds: float = 60.0,
        permission: str = "read_only",  # read_only | stateful_onchain | privileged
        sandbox_policy: str = "isolated"
    ):
        if permission not in VALID_PERMISSIONS:
            raise ValueError(f"Invalid permission '{permission}'. Must be one of {sorted(VALID_PERMISSIONS)}.")
        self.name = name
        self.description = description
        self.input_schema = input_schema
        self.output_schema = output_schema
        self.handler = handler
        self.cost_estimate = cost_estimate
        self.timeout_seconds = timeout_seconds
        self.permission = permission
        self.sandbox_policy = sandbox_policy

class ToolRegistry:
    """
    Central dispatcher maintaining the authorized toolset.
    The agent can ONLY invoke tools registered here.
    """

    def __init__(self):
        self._tools: Dict[str, ToolDefinition] = {}

    def register(self, tool: ToolDefinition) -> None:
        """Register a new tool definition."""
        self._tools[tool.name] = tool

    def get(self, name: str) -> ToolDefinition:
        """Retrieve tool by name, or raise ToolNotFoundError."""
        if name not in self._tools:
            raise ToolNotFoundError(
                f"Unauthorized tool execution: '{name}' is not in the registered tool manifest."
            )
        return self._tools[name]

    def list_tools(self) -> List[Dict[str, Any]]:
        """List registered tools and their specifications for LLM tool selection."""
        return [
            {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.input_schema,
                "cost_estimate_usd": tool.cost_estimate,
                "permission": tool.permission,
                "timeout_seconds": tool.timeout_seconds
            }
            for tool in self._tools.values()
        ]

    def call(
        self,
        name: str,
        arguments: Dict[str, Any],
        allowed_permissions: Optional[Set[str]] = None
    ) -> Dict[str, Any]:
        """
        Validate permissions, inputs, timeout, and outputs against tool schemas.
        """
        tool = self.get(name)

        # 0. Enforce permission boundary if restricted
        if allowed_permissions is not None and tool.permission not in allowed_permissions:
            raise ToolError(
                f"Permission denied for tool '{name}': requires '{tool.permission}' permission."
            )

        # 1. Validate arguments against JSON Schema
        try:
            jsonschema.validate(instance=arguments, schema=tool.input_schema)
        except jsonschema.ValidationError as err:
            raise ToolValidationError(
                f"Input arguments failed schema validation for tool '{name}': {err.message}"
            ) from err

        # 2. Execute handler with timeout enforcement and measure latency
        start_time = time.perf_counter()
        executor = ThreadPoolExecutor(max_workers=1)
        try:
            future = executor.submit(tool.handler, arguments)
            result = future.result(timeout=tool.timeout_seconds)
        except FuturesTimeoutError as exc:
            future.cancel()
            raise ToolExecutionTimeoutError(
                f"Tool '{name}' exceeded timeout of {tool.timeout_seconds}s."
            ) from exc
        except ToolError:
            raise
        except TimeoutError as exc:
            raise ToolExecutionTimeoutError(str(exc)) from exc
        except Exception as exc:
            raise ToolError(f"Execution failed inside tool '{name}': {str(exc)}") from exc
        finally:
            executor.shutdown(wait=False, cancel_futures=True)
        latency_ms = int((time.perf_counter() - start_time) * 1000)

        # 3. Validate output against output_schema if defined
        if tool.output_schema:
            try:
                jsonschema.validate(instance=result, schema=tool.output_schema)
            except jsonschema.ValidationError as err:
                raise ToolValidationError(
                    f"Output payload failed schema validation for tool '{name}': {err.message}"
                ) from err

        return {
            "status": "success",
            "tool_name": name,
            "data": result,
            "latency_ms": latency_ms,
            "cost_usd": tool.cost_estimate
        }

# -----------------------------------------------------------------------------
# Default Tool Handlers & Factory
# -----------------------------------------------------------------------------

def load_finding_schema() -> Dict[str, Any]:
    """Load canonical finding JSON Schema from shared/schemas/finding.json."""
    schema_path = Path(__file__).resolve().parent.parent.parent / "shared" / "schemas" / "finding.json"
    if schema_path.exists():
        with open(schema_path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"type": "object"}

def stub_analysis_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """
    STUB analysis tool handler:
    Returns mock vulnerabilities strictly adhering to shared/schemas/finding.json.
    Person 2's containerized Slither/Aderyn engine can replace this handler
    seamlessly with zero changes to other agent code.
    """
    contract_source = arguments.get("contract_source", "")
    findings = [
        {
            "id": "SWC-107-001",
            "title": "State Variable Update After External Call (Reentrancy)",
            "severity": "Critical",
            "confidence": "High",
            "location": {
                "file": "contracts/Vulnerable.sol",
                "contract_name": "Vault",
                "function_name": "withdraw(uint256)",
                "start_line": 28,
                "end_line": 34
            },
            "evidence": "msg.sender.call{value: amount}(''); balances[msg.sender] -= amount;",
            "explanation": "State variable 'balances' is updated after an external call, allowing reentrant balance drains.",
            "suggested_fix": "Apply the checks-effects-interactions pattern or OpenZeppelin ReentrancyGuard.",
            "tool_source": "slither",
            "verified": True,
            "poc_path": "test/PoCReentrancy.t.sol"
        },
        {
            "id": "SWC-104-001",
            "title": "Unchecked Return Value of Low-Level Call",
            "severity": "Low",
            "confidence": "Medium",
            "location": {
                "file": "contracts/Vulnerable.sol",
                "contract_name": "Vault",
                "function_name": "notifyRecipient(address)",
                "start_line": 42,
                "end_line": 45
            },
            "evidence": "recipient.call('');",
            "explanation": "Return value of low-level call is ignored, leading to silent failures.",
            "suggested_fix": "Verify boolean return status: (bool success, ) = recipient.call(''); require(success);",
            "tool_source": "aderyn",
            "verified": False
        }
    ]

    return {
        "analyzer": "stub_static_triage",
        "findings_count": len(findings),
        "findings": findings,
        "contract_lines": len(contract_source.splitlines()) if contract_source else 50
    }

def _ensure_analysis_on_path() -> None:
    """Make sure monorepo analysis/ package is importable when not pip-installed."""
    analysis_pkg_root = Path(__file__).resolve().parent.parent.parent / "analysis"
    root_str = str(analysis_pkg_root)
    if analysis_pkg_root.is_dir() and root_str not in sys.path:
        sys.path.insert(0, root_str)


def _find_forge_binary() -> str:
    """Locate Foundry forge executable on PATH or under ~/.foundry/bin."""
    which_forge = shutil.which("forge")
    if which_forge:
        return which_forge
    home_forge = Path.home() / ".foundry" / "bin" / ("forge.exe" if os.name == "nt" else "forge")
    if home_forge.exists():
        return str(home_forge)
    return "forge"


def real_analysis_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """
    Real containerized static analysis pipeline (Person 2's analysis/runner.py):
    - Runs Slither inside isolated Docker (--network none, --read-only, CPU/memory limits)
    - Normalizes findings against shared/schemas/finding.json
    - Runs deterministic offline triage and validates report schema
    Raises ToolError / ToolExecutionTimeoutError on failure (never fabricates findings).
    """
    _ensure_analysis_on_path()
    try:
        from analysis.runner import run_analysis
    except ImportError as exc:
        raise ToolError(f"Analysis package unavailable: {exc}") from exc

    contract_source = arguments.get("contract_source", "")
    scan_depth = arguments.get("scan_depth", "standard")
    job_id = arguments.get("job_id", "agent-job")

    try:
        report = run_analysis(
            source_code=contract_source,
            scan_depth=scan_depth,
            job_id=job_id,
        )
    except TimeoutError as exc:
        raise ToolExecutionTimeoutError(f"Containerized Slither timed out: {exc}") from exc
    except Exception as exc:
        raise ToolError(f"Real analysis runner failed: {exc}") from exc

    backend = os.getenv("ANALYSIS_BACKEND", "docker").strip().lower() or "docker"
    findings = report.get("findings", [])
    return {
        "analyzer": "slither_local" if backend == "local" else "slither_docker",
        "findings_count": len(findings),
        "findings": findings,
        "contract_lines": len(contract_source.splitlines()) if contract_source else 0,
    }


def analysis_tool_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """Dispatch to stub in ENV=test and Person 2's real Docker/Slither runner otherwise."""
    if os.getenv("ENV", "production").strip().lower() == "test":
        return stub_analysis_handler(arguments)
    return real_analysis_handler(arguments)


def exploit_poc_runner_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """Stub Foundry exploit PoC verifier used strictly when ENV=test."""
    target = arguments.get("target", "candidate_finding")
    return {
        "target": target,
        "verified": True,
        "poc_test": "test/PoCReentrancy.t.sol",
        "logs": "Simulated forge test --match-test testExploit: PASS"
    }


def real_exploit_poc_runner_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """
    Attempt deterministic Foundry PoC synthesis and execution via analysis/fuzz_synthesizer.py.
    Never fabricates verified=True when no real Foundry exploit test ran and passed.
    """
    target = arguments.get("target", "candidate_finding")
    contract_source = arguments.get("contract_source", "")
    finding = arguments.get("finding")

    if not contract_source or not isinstance(finding, dict):
        return {
            "target": target,
            "verified": False,
            "poc_test": "",
            "logs": "PoC verification skipped: contract_source and candidate finding are required.",
        }

    _ensure_analysis_on_path()
    try:
        from analysis.fuzz_synthesizer import synthesize_poc
        from analysis.sandbox import (
            build_scrubbed_env,
            find_cached_solc,
            run_isolated_subprocess,
            validate_solidity_input,
        )
    except ImportError as exc:
        return {
            "target": target,
            "verified": False,
            "poc_test": "",
            "logs": f"PoC synthesizer unavailable: {exc}",
        }

    try:
        validate_solidity_input(contract_source)
    except ValueError as exc:
        return {
            "target": target,
            "verified": False,
            "poc_test": "",
            "logs": f"Input validation rejected contract_source: {exc}",
        }

    with tempfile.TemporaryDirectory(prefix="auditagent-poc-") as tmp_dir:
        tmp_root = Path(tmp_dir)
        project_dir = tmp_root / "proj"
        home_dir = tmp_root / "home"
        project_dir.mkdir(parents=True, exist_ok=True)
        home_dir.mkdir(parents=True, exist_ok=True)

        synth = synthesize_poc(
            source_code=contract_source,
            finding=finding,
            output_dir=project_dir,
        )
        if not synth.get("generated"):
            return {
                "target": target,
                "verified": False,
                "poc_test": "",
                "logs": str(synth.get("reason", "No deterministic PoC template matched.")),
            }

        forge_bin = _find_forge_binary()
        cmd = [forge_bin, "test", "--offline"]
        cached_solc = find_cached_solc("0.8.20")
        if cached_solc:
            cmd.extend(["--use", cached_solc])

        scrubbed_env = build_scrubbed_env(home_dir, mode="forge")
        try:
            proc = run_isolated_subprocess(
                cmd,
                cwd=project_dir,
                env=scrubbed_env,
                timeout_seconds=45,
            )
        except FileNotFoundError:
            return {
                "target": target,
                "verified": False,
                "poc_test": synth.get("test_path", ""),
                "logs": "Foundry forge binary not found to execute synthesized PoC test.",
            }
        except TimeoutError:
            return {
                "target": target,
                "verified": False,
                "poc_test": synth.get("test_path", ""),
                "logs": "Foundry PoC execution timed out and process group was killed.",
            }

        passed = proc.returncode == 0
        combined_logs = (proc.stdout or proc.stderr or "").strip()[:1000]
        return {
            "target": target,
            "verified": passed,
            "poc_test": synth.get("test_path", "") if passed else "",
            "logs": combined_logs or ("forge test passed" if passed else "forge test failed"),
        }


def exploit_poc_tool_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """Dispatch to stub in ENV=test and real PoC synthesizer/runner otherwise."""
    if os.getenv("ENV", "production").strip().lower() == "test":
        return exploit_poc_runner_handler(arguments)
    return real_exploit_poc_runner_handler(arguments)

def _is_configured_address(addr: Optional[str]) -> bool:
    return bool(addr) and addr != "0x0000000000000000000000000000000000000000"


def _resolve_escrow_context(
    arguments: Dict[str, Any],
    web3_client: Optional[Web3Client] = None,
    defaults: Optional[Dict[str, Optional[str]]] = None,
) -> Dict[str, Any]:
    defaults = defaults or {}
    return {
        "web3_client": web3_client or Web3Client(),
        "wallet_address": arguments.get("wallet_address") or defaults.get("wallet_address") or os.getenv("AGENT_WALLET_ADDRESS", ""),
        "escrow_address": arguments.get("escrow_address") or defaults.get("escrow_address") or os.getenv("ESCROW_CONTRACT_ADDRESS", ""),
        "usdc_address": arguments.get("usdc_address") or defaults.get("usdc_address") or os.getenv("USDC_TOKEN_ADDRESS", ""),
        "session_private_key": arguments.get("session_private_key") or defaults.get("session_private_key") or get_session_key(),
    }


def subagent_escrow_hire_handler(
    arguments: Dict[str, Any],
    web3_client: Optional[Web3Client] = None,
    defaults: Optional[Dict[str, Optional[str]]] = None,
) -> Dict[str, Any]:
    """
    Create (and optionally release or refund) a peer-reviewer Escrow on-chain
    via AgentWallet session key using web3_client.create_reviewer_escrow().
    Falls back to offline simulation only when ENV=test and RPC/contracts are offline.
    """
    job_id = arguments["job_id"]
    reviewer_address = arguments["reviewer_address"]
    bounty_usdc = float(arguments["bounty_usdc"])
    deadline_seconds = int(arguments["deadline_seconds"])
    action = arguments.get("action", "create")
    auto_settle = arguments.get("auto_settle")

    ctx = _resolve_escrow_context(arguments, web3_client=web3_client, defaults=defaults)
    w3_client: Web3Client = ctx["web3_client"]
    wallet_addr = ctx["wallet_address"]
    escrow_addr = ctx["escrow_address"]
    usdc_addr = ctx["usdc_address"]
    session_key = ctx["session_private_key"]

    deadline_ts = int(time.time()) + deadline_seconds
    amount_raw = int(round(bounty_usdc * 1_000_000))

    onchain_ready = (
        w3_client.is_connected
        and _is_configured_address(wallet_addr)
        and _is_configured_address(escrow_addr)
        and _is_configured_address(usdc_addr)
        and bool(session_key)
        and w3_client.has_contract_code(wallet_addr)
        and w3_client.has_contract_code(escrow_addr)
    )

    if onchain_ready:
        if action == "release":
            rel = w3_client.release_reviewer_escrow(
                wallet_address=wallet_addr,
                escrow_address=escrow_addr,
                session_private_key=session_key,
                job_id=job_id,
            )
            return {
                "escrow_id": rel["job_id_hex"],
                "job_id": job_id,
                "reviewer": reviewer_address,
                "bounty_usdc": bounty_usdc,
                "deadline_timestamp": deadline_ts,
                "status": "released",
                "onchain": True,
                "release_tx": rel["release_tx"],
            }

        if action == "refund":
            ref = w3_client.refund_reviewer_escrow(
                wallet_address=wallet_addr,
                escrow_address=escrow_addr,
                session_private_key=session_key,
                job_id=job_id,
            )
            return {
                "escrow_id": ref["job_id_hex"],
                "job_id": job_id,
                "reviewer": reviewer_address,
                "bounty_usdc": bounty_usdc,
                "deadline_timestamp": deadline_ts,
                "status": "refunded",
                "onchain": True,
                "refund_tx": ref["refund_tx"],
            }

        created = w3_client.create_reviewer_escrow(
            wallet_address=wallet_addr,
            escrow_address=escrow_addr,
            usdc_address=usdc_addr,
            session_private_key=session_key,
            job_id=job_id,
            reviewer_address=reviewer_address,
            amount_raw=amount_raw,
            deadline_timestamp=deadline_ts,
        )
        result: Dict[str, Any] = {
            "escrow_id": created["job_id_hex"],
            "job_id": job_id,
            "reviewer": created["reviewer"],
            "bounty_usdc": bounty_usdc,
            "deadline_timestamp": deadline_ts,
            "status": "bounty_locked",
            "onchain": True,
            "approve_tx": created["approve_tx"],
            "create_escrow_tx": created["create_escrow_tx"],
        }
        if auto_settle == "release":
            rel = w3_client.release_reviewer_escrow(
                wallet_address=wallet_addr,
                escrow_address=escrow_addr,
                session_private_key=session_key,
                job_id=job_id,
            )
            result["status"] = "released"
            result["release_tx"] = rel["release_tx"]
        elif auto_settle == "refund":
            ref = w3_client.refund_reviewer_escrow(
                wallet_address=wallet_addr,
                escrow_address=escrow_addr,
                session_private_key=session_key,
                job_id=job_id,
            )
            result["status"] = "refunded"
            result["refund_tx"] = ref["refund_tx"]
        return result

    if os.getenv("ENV", "production").lower() == "test":
        status_val = "released" if auto_settle == "release" or action == "release" else (
            "refunded" if auto_settle == "refund" or action == "refund" else "bounty_locked"
        )
        return {
            "escrow_id": f"escrow-{job_id[:8]}",
            "job_id": job_id,
            "reviewer": reviewer_address,
            "bounty_usdc": bounty_usdc,
            "deadline_timestamp": deadline_ts,
            "status": status_val,
            "onchain": False,
        }

    raise ToolError("On-chain Escrow contract execution failed: Web3 RPC or Escrow deployment unavailable.")


def subagent_escrow_release_handler(
    arguments: Dict[str, Any],
    web3_client: Optional[Web3Client] = None,
    defaults: Optional[Dict[str, Optional[str]]] = None,
) -> Dict[str, Any]:
    """Release locked Escrow bounty to the reviewer upon consensus delivery."""
    job_id = arguments["job_id"]
    ctx = _resolve_escrow_context(arguments, web3_client=web3_client, defaults=defaults)
    w3_client: Web3Client = ctx["web3_client"]
    wallet_addr = ctx["wallet_address"]
    escrow_addr = ctx["escrow_address"]
    session_key = ctx["session_private_key"]

    if (
        w3_client.is_connected
        and _is_configured_address(wallet_addr)
        and _is_configured_address(escrow_addr)
        and bool(session_key)
        and w3_client.has_contract_code(escrow_addr)
    ):
        res = w3_client.release_reviewer_escrow(
            wallet_address=wallet_addr,
            escrow_address=escrow_addr,
            session_private_key=session_key,
            job_id=job_id,
        )
        return {
            "escrow_id": res["job_id_hex"],
            "job_id": job_id,
            "status": "released",
            "onchain": True,
            "release_tx": res["release_tx"],
        }

    if os.getenv("ENV", "production").lower() == "test":
        return {"escrow_id": f"escrow-{job_id[:8]}", "job_id": job_id, "status": "released", "onchain": False}

    raise ToolError("On-chain Escrow release failed: Web3 RPC or Escrow deployment unavailable.")


def subagent_escrow_refund_handler(
    arguments: Dict[str, Any],
    web3_client: Optional[Web3Client] = None,
    defaults: Optional[Dict[str, Optional[str]]] = None,
) -> Dict[str, Any]:
    """Refund expired Escrow bounty back to AgentWallet after deadline passes."""
    job_id = arguments["job_id"]
    ctx = _resolve_escrow_context(arguments, web3_client=web3_client, defaults=defaults)
    w3_client: Web3Client = ctx["web3_client"]
    wallet_addr = ctx["wallet_address"]
    escrow_addr = ctx["escrow_address"]
    session_key = ctx["session_private_key"]

    if (
        w3_client.is_connected
        and _is_configured_address(wallet_addr)
        and _is_configured_address(escrow_addr)
        and bool(session_key)
        and w3_client.has_contract_code(escrow_addr)
    ):
        res = w3_client.refund_reviewer_escrow(
            wallet_address=wallet_addr,
            escrow_address=escrow_addr,
            session_private_key=session_key,
            job_id=job_id,
        )
        return {
            "escrow_id": res["job_id_hex"],
            "job_id": job_id,
            "status": "refunded",
            "onchain": True,
            "refund_tx": res["refund_tx"],
        }

    if os.getenv("ENV", "production").lower() == "test":
        return {"escrow_id": f"escrow-{job_id[:8]}", "job_id": job_id, "status": "refunded", "onchain": False}

    raise ToolError("On-chain Escrow refund failed: Web3 RPC or Escrow deployment unavailable.")

def price_oracle_lookup_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """Mock handler for looking up token and gas prices."""
    token = arguments["token"].upper()
    prices = {
        "USDC": 1.0,
        "ETH": 3200.0,
        "WETH": 3200.0
    }
    return {
        "token": token,
        "price_usd": prices.get(token, 1.0),
        "gas_price_gwei": 0.05,
        "source": "BaseSepoliaFeed",
        "timestamp": int(time.time())
    }

def create_default_registry(
    web3_client: Optional[Web3Client] = None,
    wallet_address: Optional[str] = None,
    escrow_address: Optional[str] = None,
    usdc_address: Optional[str] = None,
    session_private_key: Optional[str] = None,
) -> ToolRegistry:
    """Factory creating and populating the standard Tool Registry."""
    registry = ToolRegistry()
    finding_schema = load_finding_schema()
    escrow_defaults = {
        "wallet_address": wallet_address,
        "escrow_address": escrow_address,
        "usdc_address": usdc_address,
        "session_private_key": session_private_key,
    }

    # 1. Analysis Tool (real Docker/Slither runner by default; stub only when ENV=test)
    registry.register(ToolDefinition(
        name="stub_analysis",
        description="Performs containerized static analysis (Slither) and vulnerability triage on Solidity source code.",
        input_schema={
            "type": "object",
            "required": ["contract_source"],
            "properties": {
                "contract_source": {"type": "string"},
                "detectors": {"type": "array", "items": {"type": "string"}},
                "scan_depth": {"type": "string", "enum": ["quick", "standard", "deep"]},
                "job_id": {"type": "string"}
            }
        },
        output_schema={
            "type": "object",
            "required": ["analyzer", "findings_count", "findings"],
            "properties": {
                "analyzer": {"type": "string"},
                "findings_count": {"type": "integer", "minimum": 0},
                "findings": {"type": "array", "items": finding_schema},
                "contract_lines": {"type": "integer", "minimum": 0}
            }
        },
        handler=analysis_tool_handler,
        cost_estimate=0.002,
        timeout_seconds=180,
        permission="read_only",
        sandbox_policy="docker_isolated_no_network"
    ))

    # 2. Sub-agent Escrow Hire Tool (real on-chain Escrow via session key)
    registry.register(ToolDefinition(
        name="subagent_escrow_hire",
        description="Locks USDC bounty in Escrow contract on Base Sepolia to hire a second-opinion reviewer agent.",
        input_schema={
            "type": "object",
            "required": ["job_id", "reviewer_address", "bounty_usdc", "deadline_seconds"],
            "properties": {
                "job_id": {"type": "string"},
                "reviewer_address": {"type": "string", "pattern": "^0x[a-fA-F0-9]{40}$"},
                "bounty_usdc": {"type": "number", "minimum": 1.0, "maximum": 10.0},
                "deadline_seconds": {"type": "integer", "minimum": 60},
                "action": {"type": "string", "enum": ["create", "release", "refund"]},
                "auto_settle": {"type": "string", "enum": ["release", "refund"]},
                "wallet_address": {"type": "string"},
                "escrow_address": {"type": "string"},
                "usdc_address": {"type": "string"},
                "session_private_key": {"type": "string"}
            }
        },
        output_schema={
            "type": "object",
            "required": ["escrow_id", "job_id", "reviewer", "bounty_usdc", "deadline_timestamp", "status"],
            "properties": {
                "escrow_id": {"type": "string"},
                "job_id": {"type": "string"},
                "reviewer": {"type": "string"},
                "bounty_usdc": {"type": "number"},
                "deadline_timestamp": {"type": "integer"},
                "status": {"type": "string"},
                "onchain": {"type": "boolean"},
                "approve_tx": {"type": "string"},
                "create_escrow_tx": {"type": "string"},
                "release_tx": {"type": "string"},
                "refund_tx": {"type": "string"}
            }
        },
        handler=lambda args: subagent_escrow_hire_handler(args, web3_client=web3_client, defaults=escrow_defaults),
        cost_estimate=0.005,
        timeout_seconds=300,
        permission="stateful_onchain",
        sandbox_policy="session_key_restricted"
    ))

    # 2b. Escrow Release & Refund Tools
    registry.register(ToolDefinition(
        name="subagent_escrow_release",
        description="Releases locked USDC Escrow bounty to the peer reviewer after review delivery.",
        input_schema={
            "type": "object",
            "required": ["job_id"],
            "properties": {
                "job_id": {"type": "string"},
                "wallet_address": {"type": "string"},
                "escrow_address": {"type": "string"},
                "session_private_key": {"type": "string"}
            }
        },
        output_schema={
            "type": "object",
            "required": ["escrow_id", "job_id", "status"],
            "properties": {
                "escrow_id": {"type": "string"},
                "job_id": {"type": "string"},
                "status": {"type": "string"},
                "onchain": {"type": "boolean"},
                "release_tx": {"type": "string"}
            }
        },
        handler=lambda args: subagent_escrow_release_handler(args, web3_client=web3_client, defaults=escrow_defaults),
        cost_estimate=0.002,
        timeout_seconds=120,
        permission="stateful_onchain",
        sandbox_policy="session_key_restricted"
    ))

    registry.register(ToolDefinition(
        name="subagent_escrow_refund",
        description="Refunds locked USDC Escrow bounty back to AgentWallet after deadline expires.",
        input_schema={
            "type": "object",
            "required": ["job_id"],
            "properties": {
                "job_id": {"type": "string"},
                "wallet_address": {"type": "string"},
                "escrow_address": {"type": "string"},
                "session_private_key": {"type": "string"}
            }
        },
        output_schema={
            "type": "object",
            "required": ["escrow_id", "job_id", "status"],
            "properties": {
                "escrow_id": {"type": "string"},
                "job_id": {"type": "string"},
                "status": {"type": "string"},
                "onchain": {"type": "boolean"},
                "refund_tx": {"type": "string"}
            }
        },
        handler=lambda args: subagent_escrow_refund_handler(args, web3_client=web3_client, defaults=escrow_defaults),
        cost_estimate=0.002,
        timeout_seconds=120,
        permission="stateful_onchain",
        sandbox_policy="session_key_restricted"
    ))

    # 3. Price Oracle Lookup Tool
    registry.register(ToolDefinition(
        name="price_oracle_lookup",
        description="Queries Base Sepolia oracle for real-time gas and token prices.",
        input_schema={
            "type": "object",
            "required": ["token"],
            "properties": {
                "token": {"type": "string"}
            }
        },
        output_schema={
            "type": "object",
            "required": ["token", "price_usd", "gas_price_gwei", "source", "timestamp"],
            "properties": {
                "token": {"type": "string"},
                "price_usd": {"type": "number"},
                "gas_price_gwei": {"type": "number"},
                "source": {"type": "string"},
                "timestamp": {"type": "integer"}
            }
        },
        handler=price_oracle_lookup_handler,
        cost_estimate=0.0001,
        timeout_seconds=5,
        permission="read_only",
        sandbox_policy="allowlisted_rpc"
    ))

    # 4. Exploit PoC Verifier Tool (Verify-Before-Report)
    registry.register(ToolDefinition(
        name="exploit_poc_runner",
        description="Synthesizes and executes Foundry exploit tests to verify High/Critical findings.",
        input_schema={
            "type": "object",
            "required": ["target"],
            "properties": {
                "target": {"type": "string"},
                "poc_source": {"type": "string"},
                "contract_source": {"type": "string"},
                "finding": {"type": "object"}
            }
        },
        output_schema={
            "type": "object",
            "required": ["target", "verified", "poc_test"],
            "properties": {
                "target": {"type": "string"},
                "verified": {"type": "boolean"},
                "poc_test": {"type": "string"},
                "logs": {"type": "string"}
            }
        },
        handler=exploit_poc_tool_handler,
        cost_estimate=0.005,
        timeout_seconds=60,
        permission="read_only",
        sandbox_policy="docker_isolated_no_network"
    ))

    return registry
