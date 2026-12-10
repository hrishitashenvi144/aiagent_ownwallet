"""
AuditAgent Tool Registry Subsystem
Enforces strict schema validation, cost estimation, timeouts, and permission boundaries
for all tools callable by the autonomous agent core.
"""

import time
import json
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from pathlib import Path
from typing import Dict, Any, Callable, Optional, List, Set
import jsonschema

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

def exploit_poc_runner_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """Stub Foundry exploit PoC verifier matching docs/INTERFACES.md."""
    target = arguments.get("target", "candidate_finding")
    return {
        "target": target,
        "verified": True,
        "poc_test": "test/PoCReentrancy.t.sol",
        "logs": "Simulated forge test --match-test testExploit: PASS"
    }

def subagent_escrow_hire_handler(arguments: Dict[str, Any]) -> Dict[str, Any]:
    """Mock/stub handler for hiring peer reviewer via on-chain Escrow."""
    job_id = arguments["job_id"]
    reviewer_address = arguments["reviewer_address"]
    bounty_usdc = arguments["bounty_usdc"]
    deadline = arguments["deadline_seconds"]

    return {
        "escrow_id": f"escrow-{job_id[:8]}",
        "job_id": job_id,
        "reviewer": reviewer_address,
        "bounty_usdc": bounty_usdc,
        "deadline_timestamp": deadline,
        "status": "bounty_locked"
    }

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

def create_default_registry() -> ToolRegistry:
    """Factory creating and populating the standard Tool Registry."""
    registry = ToolRegistry()
    finding_schema = load_finding_schema()

    # 1. Stub Analysis Tool (matches Person 2's future drop-in interface)
    registry.register(ToolDefinition(
        name="stub_analysis",
        description="Performs static analysis and vulnerability triage on Solidity source code.",
        input_schema={
            "type": "object",
            "required": ["contract_source"],
            "properties": {
                "contract_source": {"type": "string"},
                "detectors": {"type": "array", "items": {"type": "string"}},
                "scan_depth": {"type": "string", "enum": ["quick", "standard", "deep"]}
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
        handler=stub_analysis_handler,
        cost_estimate=0.002,
        timeout_seconds=60,
        permission="read_only",
        sandbox_policy="docker_isolated_no_network"
    ))

    # 2. Sub-agent Escrow Hire Tool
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
                "deadline_seconds": {"type": "integer", "minimum": 60}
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
                "status": {"type": "string"}
            }
        },
        handler=subagent_escrow_hire_handler,
        cost_estimate=0.005,
        timeout_seconds=300,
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
        description="Executes synthesized Foundry exploit tests inside isolated sandbox to verify High/Critical findings.",
        input_schema={
            "type": "object",
            "required": ["target"],
            "properties": {
                "target": {"type": "string"},
                "poc_source": {"type": "string"}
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
        handler=exploit_poc_runner_handler,
        cost_estimate=0.005,
        timeout_seconds=45,
        permission="read_only",
        sandbox_policy="docker_isolated_no_network"
    ))

    return registry
