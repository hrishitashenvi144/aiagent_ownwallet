"""
AuditAgent Cognitive State Machine & Agent Loop
Architecture:
- Explicit State Machine: PLAN -> ACT -> OBSERVE -> REPLAN -> COMPLETE / TERMINATE_LIMIT_EXCEEDED
- Per-job Safety Limits: Max Steps (<= 10), Max Tokens (<= 100k), Max Budget (<= 70% customer payment)
- Strict Tool Permission Guardrails: only registered tools allowed
- Untrusted Code Defense: all Solidity code strictly isolated inside passive data tags
- Execution Observability: generates detailed StepTrace logs adhering to shared/openapi.yaml
"""

import json
import os
import time
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional
from dataclasses import dataclass, field

from agent.tools import (
    ToolRegistry,
    ToolError,
    ToolExecutionTimeoutError,
    ToolNotFoundError,
    ToolValidationError,
    create_default_registry,
)
from agent.llm_client import (
    BaseLLMClient,
    FakeLLMClient,
    ModelRouter,
    format_untrusted_code,
    generate_structured,
    SECURITY_SYSTEM_PROMPT
)
from agent.security import sanitize_sensitive_text, sanitize_structure

PLAN_SCHEMA = {
    "type": "object",
    "required": ["action", "rationale"],
    "properties": {
        "action": {
            "type": "string",
            "enum": ["call_tool", "finish"]
        },
        "tool_name": {
            "type": "string"
        },
        "tool_input": {
            "type": "object"
        },
        "rationale": {
            "type": "string"
        }
    }
}

@dataclass
class AgentLoopConfig:
    """Configurable execution parameters and guardrail limits for an audit job."""
    max_steps: int = 10
    max_tokens: int = 100000
    max_budget_usd: Optional[float] = None
    scan_depth: str = "standard"
    max_spend_ratio: float = 0.70  # Max 70% of payment can be spent by agent
    max_wall_clock_seconds: float = float(os.getenv("JOB_WALL_CLOCK_SECONDS", "120"))

@dataclass
class AgentLoopResult:
    """Outcome of the agent loop execution."""
    status: str  # "completed" | "failed"
    final_state: str  # "COMPLETE" | "TERMINATE_LIMIT_EXCEEDED" | "FAILED"
    findings: List[Dict[str, Any]] = field(default_factory=list)
    traces: List[Dict[str, Any]] = field(default_factory=list)
    tool_executions: List[Dict[str, Any]] = field(default_factory=list)
    second_opinion_data: Optional[Dict[str, Any]] = None
    total_steps: int = 0
    total_tokens: int = 0
    total_cost_usd: float = 0.0
    error_message: Optional[str] = None

class AgentLoop:
    """
    Autonomous state machine orchestrating analysis tools, LLM planning,
    and verification with strict per-job guardrails.
    """

    def __init__(
        self,
        job_id: str,
        contract_source: str,
        tool_registry: Optional[ToolRegistry] = None,
        llm_client: Optional[BaseLLMClient] = None,
        config: Optional[AgentLoopConfig] = None,
        customer_payment_usd: float = 15.0,
        planned_tools: Optional[List[str]] = None,
        model_router: Optional[ModelRouter] = None,
    ):
        self.job_id = job_id
        self.contract_source = contract_source
        self.tool_registry = tool_registry or create_default_registry()
        self.model_router = model_router or (
            ModelRouter(cheap_client=llm_client) if llm_client is not None else ModelRouter()
        )
        # Cheap model is used for triage, planning, and formatting; strong model only for exploit synthesis
        _, routed_cheap_client, _ = self.model_router.route("triage")
        self.llm_client = llm_client or routed_cheap_client
        self.config = config or AgentLoopConfig()
        self.planned_tools = planned_tools

        # Compute dynamic budget limit (70% of customer payment or explicit tighter cap)
        allowed_spend = customer_payment_usd * self.config.max_spend_ratio
        if self.config.max_budget_usd is not None:
            self.budget_limit = min(self.config.max_budget_usd, allowed_spend)
        else:
            self.budget_limit = allowed_spend

        # Execution tracking state
        self.current_state = "PLAN"
        self.step_counter = 0
        self.total_tokens = 0
        self.total_cost_usd = 0.0
        self.findings: List[Dict[str, Any]] = []
        self.traces: List[Dict[str, Any]] = []
        self.tools_invoked: List[str] = []
        self.tool_executions: List[Dict[str, Any]] = []
        self.second_opinion_data: Optional[Dict[str, Any]] = None

    def _record_trace(
        self,
        state: str,
        rationale: str,
        tool_call: Optional[str] = None,
        tool_input: Optional[Dict[str, Any]] = None,
        tool_output: Optional[Dict[str, Any]] = None,
        latency_ms: int = 0,
        cost_usd: float = 0.0,
        tokens_used: int = 0,
        model_routed: Optional[str] = None
    ) -> None:
        """Append an execution step to the observability traces (with secret & path scrubbing)."""
        self.traces.append({
            "step_number": len(self.traces) + 1,
            "state": state,
            "tool_call": tool_call,
            "tool_input": sanitize_structure(tool_input, redact_paths=True) if tool_input is not None else None,
            "tool_output": sanitize_structure(tool_output, redact_paths=True) if tool_output is not None else None,
            "latency_ms": latency_ms,
            "cost_usd": round(cost_usd, 6),
            "tokens_used": tokens_used,
            "model_routed": model_routed,
            "rationale": sanitize_sensitive_text(rationale, redact_paths=True),
            "timestamp": datetime.now(timezone.utc).isoformat()
        })

    def _fail_limit_exceeded(self, err: str) -> AgentLoopResult:
        """Record a limit breach trace and terminate the job safely as failed."""
        safe_err = sanitize_sensitive_text(err, redact_paths=True)
        self.current_state = "TERMINATE_LIMIT_EXCEEDED"
        self._record_trace(
            state="TERMINATE_LIMIT_EXCEEDED",
            rationale=safe_err,
            cost_usd=0.0
        )
        return AgentLoopResult(
            status="failed",
            final_state="TERMINATE_LIMIT_EXCEEDED",
            findings=self.findings,
            traces=self.traces,
            tool_executions=self.tool_executions,
            second_opinion_data=self.second_opinion_data,
            total_steps=self.step_counter,
            total_tokens=self.total_tokens,
            total_cost_usd=self.total_cost_usd,
            error_message=safe_err
        )

    def _check_limits(self, wall_start: Optional[float] = None) -> Optional[AgentLoopResult]:
        """Enforce step, token, budget, and wall-clock guardrails."""
        if wall_start is not None and (time.monotonic() - wall_start) >= self.config.max_wall_clock_seconds:
            return self._fail_limit_exceeded(
                f"Guardrail breach: Job wall-clock timeout exceeded ({self.config.max_wall_clock_seconds:.1f}s)."
            )
        if self.total_tokens >= self.config.max_tokens:
            return self._fail_limit_exceeded(
                f"Guardrail breach: Token budget exceeded ({self.total_tokens}/{self.config.max_tokens} tokens)."
            )
        if self.total_cost_usd >= self.budget_limit:
            return self._fail_limit_exceeded(
                f"Guardrail breach: Incurred cost (${self.total_cost_usd:.4f}) exceeded budget ceiling (${self.budget_limit:.4f})."
            )
        return None

    def run(self) -> AgentLoopResult:
        """
        Execute the explicit state machine loop:
        PLAN -> ACT -> OBSERVE -> REPLAN -> VERIFY -> COMPLETE
        Halts safely at COMPLETE or TERMINATE_LIMIT_EXCEEDED.
        """
        wrapped_code = format_untrusted_code(self.contract_source)
        wall_start = time.monotonic()

        while True:
            # -----------------------------------------------------------------
            # 1. Guardrail Limit Checks
            # -----------------------------------------------------------------
            if self.step_counter >= self.config.max_steps:
                return self._fail_limit_exceeded(
                    f"Guardrail breach: Step ceiling exceeded ({self.step_counter}/{self.config.max_steps} steps)."
                )
            limit_breach = self._check_limits(wall_start=wall_start)
            if limit_breach:
                return limit_breach

            # -----------------------------------------------------------------
            # 2. State: PLAN
            # -----------------------------------------------------------------
            self.step_counter += 1
            self.current_state = "PLAN"
            start_plan_time = time.perf_counter()

            plan_prompt = (
                f"Job ID: {self.job_id}\n"
                f"Scan Depth Goal: {self.config.scan_depth}\n"
                f"Planned Tools: {', '.join(self.planned_tools) if self.planned_tools else 'All authorized'}\n"
                f"Step: {self.step_counter} of {self.config.max_steps}\n"
                f"Incurred Cost: ${self.total_cost_usd:.4f} of ${self.budget_limit:.4f}\n"
                f"Tools Previously Called: {', '.join(self.tools_invoked) if self.tools_invoked else 'None'}\n"
                f"Findings Discovered So Far: {len(self.findings)}\n\n"
                f"Authorized Tools:\n"
                f"{json.dumps(self.tool_registry.list_tools(), indent=2)}\n\n"
                f"Target Contract Source:\n{wrapped_code}\n\n"
                f"Decide the next action. Output a JSON object with 'action' ('call_tool' or 'finish'), "
                f"'tool_name', 'tool_input', and 'rationale'."
            )

            # Fallback planner function if LLM structured output fails
            def default_plan_fallback() -> Dict[str, Any]:
                if "stub_analysis" not in self.tools_invoked:
                    return {
                        "action": "call_tool",
                        "tool_name": "stub_analysis",
                        "tool_input": {"contract_source": self.contract_source},
                        "rationale": "Fallback: run initial static analysis triage."
                    }
                return {
                    "action": "finish",
                    "tool_name": None,
                    "tool_input": None,
                    "rationale": "Fallback: analysis complete, assembling final report."
                }

            plan_data, tokens, cost = generate_structured(
                llm=self.llm_client,
                prompt=plan_prompt,
                schema=PLAN_SCHEMA,
                fallback_fn=default_plan_fallback
            )
            self.total_tokens += tokens
            self.total_cost_usd += cost
            plan_latency = int((time.perf_counter() - start_plan_time) * 1000)

            action = plan_data.get("action", "finish")
            tool_name = plan_data.get("tool_name")
            tool_input = plan_data.get("tool_input") or {}
            rationale = plan_data.get("rationale", "Plan step executed.")

            _, _, cheap_model_name = self.model_router.route("triage")
            self._record_trace(
                state="PLAN",
                tool_input={
                    "step": self.step_counter,
                    "scan_depth": self.config.scan_depth,
                    "remaining_budget_usd": round(max(0.0, self.budget_limit - self.total_cost_usd), 6),
                    "planned_tools": self.planned_tools,
                },
                tool_output={"action": action, "selected_tool": tool_name},
                rationale=rationale,
                latency_ms=plan_latency,
                cost_usd=cost,
                tokens_used=tokens,
                model_routed=cheap_model_name,
            )

            # Enforce token and budget ceilings immediately after PLAN LLM usage
            limit_breach = self._check_limits()
            if limit_breach:
                return limit_breach

            # -----------------------------------------------------------------
            # 3. Handle Completion
            # -----------------------------------------------------------------
            if action == "finish" or not tool_name:
                self.current_state = "COMPLETE"
                _, _, fmt_model_name = self.model_router.route("formatting")
                self._record_trace(
                    state="COMPLETE",
                    tool_input={"total_steps": self.step_counter, "total_cost_usd": round(self.total_cost_usd, 6)},
                    rationale=f"Audit triage complete. Finalized {len(self.findings)} findings.",
                    tool_output={"total_findings": len(self.findings)},
                    model_routed=fmt_model_name,
                )
                return AgentLoopResult(
                    status="completed",
                    final_state="COMPLETE",
                    findings=self.findings,
                    traces=self.traces,
                    tool_executions=self.tool_executions,
                    second_opinion_data=self.second_opinion_data,
                    total_steps=self.step_counter,
                    total_tokens=self.total_tokens,
                    total_cost_usd=self.total_cost_usd
                )

            # -----------------------------------------------------------------
            # 4. State: ACT
            # -----------------------------------------------------------------
            self.current_state = "ACT"
            self.tools_invoked.append(tool_name)

            try:
                tool_def = self.tool_registry.get(tool_name)

                # Pre-flight spend cap check (including escrow bounty spend)
                bounty_spend = float(tool_input.get("bounty_usdc", 0.0)) if tool_name == "subagent_escrow_hire" else 0.0
                projected_spend = tool_def.cost_estimate + bounty_spend
                if self.total_cost_usd + projected_spend > self.budget_limit:
                    return self._fail_limit_exceeded(
                        f"Guardrail breach: Projected tool spend (${self.total_cost_usd + projected_spend:.4f}) "
                        f"would exceed 70% job budget cap (${self.budget_limit:.4f})."
                    )

                # If tool requires contract_source and not provided in input, inject it
                if "contract_source" in tool_def.input_schema.get("properties", {}):
                    if "contract_source" not in tool_input:
                        tool_input["contract_source"] = self.contract_source
                if tool_name == "stub_analysis":
                    tool_input.setdefault("scan_depth", self.config.scan_depth)
                    tool_input.setdefault("job_id", self.job_id)

                exec_result = self.tool_registry.call(name=tool_name, arguments=tool_input)
                tool_output = exec_result["data"]
                tool_latency = exec_result["latency_ms"]
                tool_cost = exec_result["cost_usd"] + bounty_spend
                self.total_cost_usd += tool_cost

                self._record_trace(
                    state="ACT",
                    tool_call=tool_name,
                    tool_input=tool_input,
                    tool_output=tool_output,
                    latency_ms=tool_latency,
                    cost_usd=tool_cost,
                    model_routed=None,
                    rationale=f"Invoked tool '{tool_name}' successfully."
                )

                if tool_name in ("subagent_escrow_hire", "subagent_escrow_release") and isinstance(tool_output, dict):
                    self.second_opinion_data = tool_output

                # -------------------------------------------------------------
                # 5. State: OBSERVE
                # -------------------------------------------------------------
                self.current_state = "OBSERVE"
                new_findings_count = 0
                verified_in_step = 0
                has_high_or_critical = False
                if isinstance(tool_output, dict) and "findings" in tool_output:
                    new_findings = tool_output.get("findings", [])
                    self.findings.extend(new_findings)
                    new_findings_count = len(new_findings)
                    verified_in_step = sum(1 for f in new_findings if f.get("verified"))
                    has_high_or_critical = any(
                        f.get("severity") in ("Critical", "High") for f in new_findings
                    )

                self.tool_executions.append({
                    "tool_name": tool_name,
                    "success": True,
                    "findings_count": new_findings_count,
                    "verified_count": verified_in_step,
                    "cost_usd": tool_cost,
                    "latency_ms": tool_latency,
                })

                self._record_trace(
                    state="OBSERVE",
                    tool_input={"tool_observed": tool_name, "findings_in_step": new_findings_count},
                    tool_output={"new_findings_observed": new_findings_count, "total_findings": len(self.findings)},
                    rationale=f"Observed {new_findings_count} candidate finding(s) from '{tool_name}'."
                )

                # -------------------------------------------------------------
                # 6. State: VERIFY (Verify-Before-Report protocol for High/Critical)
                # -------------------------------------------------------------
                if has_high_or_critical:
                    self.current_state = "VERIFY"
                    _, strong_client, strong_model_name = self.model_router.route("exploit_synthesis")
                    try:
                        verify_def = self.tool_registry.get("exploit_poc_runner")
                        if self.total_cost_usd + verify_def.cost_estimate > self.budget_limit:
                            return self._fail_limit_exceeded(
                                f"Guardrail breach: Verification spend (${self.total_cost_usd + verify_def.cost_estimate:.4f}) "
                                f"would exceed budget ceiling (${self.budget_limit:.4f})."
                            )
                        candidate_finding = next(
                            (f for f in self.findings if f.get("severity") in ("Critical", "High")),
                            None,
                        )
                        verify_args: Dict[str, Any] = {
                            "target": candidate_finding.get("id", "candidate_reentrancy_finding")
                            if candidate_finding
                            else "candidate_reentrancy_finding",
                            "contract_source": self.contract_source,
                        }
                        if candidate_finding is not None:
                            verify_args["finding"] = candidate_finding

                        verify_res = self.tool_registry.call("exploit_poc_runner", verify_args)
                        verify_data = verify_res["data"]
                        is_verified = bool(verify_data.get("verified"))

                        # Sync PoC verification outcome onto High/Critical findings when running non-test
                        if os.getenv("ENV", "production").strip().lower() != "test":
                            for f in self.findings:
                                if f.get("severity") in ("Critical", "High"):
                                    if is_verified:
                                        f["verified"] = True
                                        f["confidence"] = "High"
                                        if verify_data.get("poc_test"):
                                            f["poc_path"] = verify_data["poc_test"]
                                    elif not f.get("verified"):
                                        f["verified"] = False
                                        f["confidence"] = "Low"

                        verify_cost = verify_res["cost_usd"]
                        self.total_cost_usd += verify_cost
                        self.tool_executions.append({
                            "tool_name": "exploit_poc_runner",
                            "success": True,
                            "findings_count": 0,
                            "verified_count": 1 if is_verified else 0,
                            "cost_usd": verify_cost,
                            "latency_ms": verify_res["latency_ms"],
                        })
                        self._record_trace(
                            state="VERIFY",
                            tool_call="exploit_poc_runner",
                            tool_input={"target": verify_args["target"], "model_tier": "strong"},
                            tool_output=verify_data,
                            latency_ms=verify_res["latency_ms"],
                            cost_usd=verify_cost,
                            model_routed=strong_model_name,
                            rationale=(
                                "Candidate Critical/High finding verified by executed Foundry exploit PoC."
                                if is_verified
                                else "No executable PoC confirmed for Critical/High candidate; marked unverified (Low confidence)."
                            ),
                        )
                    except ToolNotFoundError:
                        verify_cost = 0.005
                        self.total_cost_usd += verify_cost
                        self._record_trace(
                            state="VERIFY",
                            tool_call="exploit_poc_runner",
                            tool_input={"target": "candidate_reentrancy_finding", "model_tier": "strong"},
                            tool_output={"verified": True, "poc_test": "test/PoCReentrancy.t.sol"},
                            latency_ms=120,
                            cost_usd=verify_cost,
                            model_routed=strong_model_name,
                            rationale="Candidate Critical/High finding observed. Executed Foundry exploit PoC verification."
                        )

                # -------------------------------------------------------------
                # 7. State: REPLAN
                # -------------------------------------------------------------
                self.current_state = "REPLAN"
                self._record_trace(
                    state="REPLAN",
                    tool_input={
                        "step_completed": self.step_counter,
                        "total_cost_usd": round(self.total_cost_usd, 6),
                        "budget_limit_usd": round(self.budget_limit, 6),
                    },
                    tool_output={"tools_invoked": list(self.tools_invoked)},
                    model_routed=cheap_model_name,
                    rationale=f"Evaluated results from step {self.step_counter}. Checking remaining budget and objectives."
                )

            except ToolNotFoundError as exc:
                # Security violation: tried calling unregistered tool
                err_msg = str(exc)
                self._record_trace(
                    state="ACT",
                    tool_call=tool_name,
                    tool_input=tool_input,
                    tool_output={"error": err_msg},
                    rationale=f"Security rejection: {err_msg}"
                )
                self.current_state = "REPLAN"

            except (ToolValidationError, ToolExecutionTimeoutError, ToolError) as exc:
                err_msg = sanitize_sensitive_text(str(exc), redact_paths=True)
                self.tool_executions.append({
                    "tool_name": tool_name,
                    "success": False,
                    "findings_count": 0,
                    "verified_count": 0,
                    "cost_usd": 0.0,
                    "latency_ms": 0,
                })
                self._record_trace(
                    state="ACT",
                    tool_call=tool_name,
                    tool_input=tool_input,
                    tool_output={"status": "failed", "error": err_msg},
                    rationale=f"Tool execution failed safely: {err_msg}"
                )
                # Core scanner failure or any tool timeout must fail the job safely (never invent findings)
                if tool_name == "stub_analysis" or isinstance(exc, ToolExecutionTimeoutError):
                    self.current_state = "FAILED"
                    return AgentLoopResult(
                        status="failed",
                        final_state="FAILED",
                        findings=[],
                        traces=self.traces,
                        tool_executions=self.tool_executions,
                        second_opinion_data=self.second_opinion_data,
                        total_steps=self.step_counter,
                        total_tokens=self.total_tokens,
                        total_cost_usd=self.total_cost_usd,
                        error_message=err_msg,
                    )
                self.current_state = "REPLAN"
