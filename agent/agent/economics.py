"""
AuditAgent Economic Brain: Contract Complexity Analysis, Depth Planner, and Dynamic Pricing Engine.

Key invariants:
- Spend cap: planned cost never exceeds 70% of customer payment (minimum 30% gross margin).
- Spend-or-skip: a tool is skipped if its expected value is less than its estimated cost,
  or if adding it would breach the 70% spend ceiling.
- Memory-calibrated: both PricingEngine and DepthPlanner read past outcomes and tool stats from SQLite.
"""

import re
from dataclasses import dataclass, field
from typing import Dict, Any, List, Optional

from agent.database import JobDatabase
from agent.tools import ToolRegistry, create_default_registry


TIER_BASELINES: Dict[str, Dict[str, Any]] = {
    "quick": {"base_cost_usd": 5.0, "base_margin_rate": 0.50, "base_price_usdc": 10.0, "estimated_time_seconds": 45},
    "standard": {"base_cost_usd": 7.5, "base_margin_rate": 0.50, "base_price_usdc": 15.0, "estimated_time_seconds": 120},
    "deep": {"base_cost_usd": 15.0, "base_margin_rate": 0.50, "base_price_usdc": 30.0, "estimated_time_seconds": 300},
}


@dataclass
class ContractComplexity:
    """Static complexity signals extracted from untrusted Solidity source."""
    lines_of_code: int
    external_calls: int
    has_proxy_pattern: bool
    contract_archetype: str
    complexity_score: float


@dataclass
class ToolPlanDecision:
    """Decision record for whether a registered tool is included or skipped."""
    tool_name: str
    estimated_cost_usd: float
    expected_value_usd: float
    included: bool
    reason: str


@dataclass
class ScanPlan:
    """Economic execution plan produced by DepthPlanner."""
    chosen_tier: str
    customer_payment_usd: float
    budget_cap_usd: float
    planned_cost_usd: float
    min_margin_usd: float
    complexity: ContractComplexity
    selected_tools: List[str] = field(default_factory=list)
    skipped_tools: List[Dict[str, Any]] = field(default_factory=list)
    decisions: List[ToolPlanDecision] = field(default_factory=list)


@dataclass
class QuoteCalculation:
    """Dynamic price quote computed by PricingEngine."""
    scan_depth: str
    estimated_cost_usd: float
    margin_usd: float
    margin_rate: float
    price_usdc: float
    price_raw: str
    estimated_time_seconds: int
    complexity: ContractComplexity
    history_adjusted: bool


def analyze_contract_complexity(contract_source: str) -> ContractComplexity:
    """Measure Solidity size, external calls, and proxy pattern indicators."""
    non_empty_lines = [ln for ln in contract_source.splitlines() if ln.strip()]
    loc = len(non_empty_lines)

    ext_call_matches = re.findall(
        r"\.(?:call|delegatecall|staticcall|send|transfer)\s*(?:\{|\()",
        contract_source,
    )
    interface_call_matches = re.findall(
        r"\bI[A-Z][A-Za-z0-9_]*\([^)]+\)\.[a-zA-Z_][A-Za-z0-9_]*\(",
        contract_source,
    )
    external_calls = len(ext_call_matches) + len(interface_call_matches)

    has_proxy = bool(
        re.search(
            r"\b(?:delegatecall|ERC1967|UUPS|TransparentUpgradeableProxy|Proxy|_implementation|upgradeTo)\b",
            contract_source,
            flags=re.IGNORECASE,
        )
    )

    if has_proxy:
        archetype = "Proxy"
    elif re.search(r"\b(?:withdraw|deposit|vault|balances)\b", contract_source, flags=re.IGNORECASE):
        archetype = "Vault"
    elif re.search(r"\b(?:ERC20|transferFrom|allowance|totalSupply)\b", contract_source, flags=re.IGNORECASE):
        archetype = "Token"
    else:
        archetype = "General"

    score = min(
        100.0,
        (loc * 0.25) + (external_calls * 12.0) + (25.0 if has_proxy else 0.0),
    )

    return ContractComplexity(
        lines_of_code=loc,
        external_calls=external_calls,
        has_proxy_pattern=has_proxy,
        contract_archetype=archetype,
        complexity_score=round(score, 2),
    )


class PricingEngine:
    """
    Calculates audit quotes as `estimated_cost + margin`, calibrated by
    contract complexity and historical cost actuals stored in SQLite.
    """

    def __init__(self, db: Optional[JobDatabase] = None):
        self.db = db or JobDatabase()

    def calculate_quote(self, contract_source: str, scan_depth: str = "standard") -> QuoteCalculation:
        tier_key = scan_depth if scan_depth in TIER_BASELINES else "standard"
        baseline = TIER_BASELINES[tier_key]
        complexity = analyze_contract_complexity(contract_source)

        base_cost = float(baseline["base_cost_usd"])
        base_margin_rate = float(baseline["base_margin_rate"])
        base_price = float(baseline["base_price_usdc"])

        # Add complexity surcharge only for non-trivial contracts
        loc_surcharge = max(0, complexity.lines_of_code - 80) * 0.02
        call_surcharge = max(0, complexity.external_calls - 2) * 0.50
        proxy_surcharge = 2.0 if complexity.has_proxy_pattern else 0.0
        complexity_surcharge = round(loc_surcharge + call_surcharge + proxy_surcharge, 4)

        estimated_cost = base_cost + complexity_surcharge
        margin_rate = base_margin_rate
        history_adjusted = False

        stats = self.db.get_tier_cost_stats(tier_key)
        if stats and stats["job_count"] > 0:
            avg_actual = float(stats["avg_actual_cost_usd"])
            avg_est = max(float(stats["avg_estimated_cost_usd"]), 0.01)

            if avg_actual > base_cost:
                # Actual costs ran above estimate: raise cost baseline and add risk margin buffer
                history_adjusted = True
                estimated_cost = avg_actual + complexity_surcharge
                overrun_ratio = (avg_actual - avg_est) / avg_est
                margin_rate = min(0.70, base_margin_rate + min(0.15, max(0.0, overrun_ratio) * 0.20))
            elif avg_actual >= 1.0 and avg_actual < base_cost * 0.85:
                # Real-scale historical efficiency: gently lower cost estimate (capped at 20% discount)
                history_adjusted = True
                blended_cost = 0.5 * base_cost + 0.5 * avg_actual
                estimated_cost = max(base_cost * 0.80, blended_cost) + complexity_surcharge

        # Guarantee at least a 30% gross margin (cost <= 70% of quote)
        margin_rate = max(0.30, margin_rate)
        price_usdc = round(estimated_cost / (1.0 - margin_rate), 2)

        # Preserve exact baseline quote when unadjusted and contract is simple
        if not history_adjusted and complexity_surcharge == 0.0:
            price_usdc = base_price

        margin_usd = round(price_usdc - estimated_cost, 4)
        price_raw = str(int(round(price_usdc * 1_000_000)))
        est_time = int(baseline["estimated_time_seconds"] + complexity.lines_of_code * 0.2)
        if not history_adjusted and complexity_surcharge == 0.0:
            est_time = int(baseline["estimated_time_seconds"])

        return QuoteCalculation(
            scan_depth=tier_key,
            estimated_cost_usd=round(estimated_cost, 4),
            margin_usd=margin_usd,
            margin_rate=round(margin_rate, 4),
            price_usdc=price_usdc,
            price_raw=price_raw,
            estimated_time_seconds=est_time,
            complexity=complexity,
            history_adjusted=history_adjusted,
        )


class DepthPlanner:
    """
    Economic planner that selects scan tier (quick / standard / deep) and decides
    which tools to run or skip based on payment, complexity, tool costs, and SQLite memory.
    Never schedules more than 70% of customer payment.
    """

    MAX_SPEND_RATIO = 0.70

    def __init__(
        self,
        db: Optional[JobDatabase] = None,
        tool_registry: Optional[ToolRegistry] = None,
    ):
        self.db = db or JobDatabase()
        self.tool_registry = tool_registry or create_default_registry()

    def _estimate_tool_economics(
        self,
        tool_name: str,
        complexity: ContractComplexity,
        payment_usdc: float,
    ) -> tuple[float, float]:
        """Return (estimated_cost_usd, expected_value_usd) informed by registry and SQLite memory."""
        base_cost = self.tool_registry.get(tool_name).cost_estimate
        stats = self.db.get_tool_stats(tool_name, complexity.contract_archetype)
        hist_count = int(stats.get("cnt", 0))
        hist_avg_cost = float(stats.get("avg_cost", 0.0))
        hist_findings = float(stats.get("avg_findings", 0.0))
        hist_verified = float(stats.get("avg_verified", 0.0))

        # Historical precision multiplier from past verified/finding outcomes
        memory_boost = 1.0
        if hist_count > 0:
            memory_boost = 0.8 + min(1.5, hist_findings * 0.3 + hist_verified * 0.8)

        if tool_name == "stub_analysis":
            est_cost = max(base_cost, hist_avg_cost) if hist_count > 0 else base_cost
            exp_value = (1.50 + complexity.complexity_score * 0.05) * memory_boost
            return round(est_cost, 6), round(exp_value, 4)

        if tool_name == "price_oracle_lookup":
            est_cost = max(base_cost, hist_avg_cost) if hist_count > 0 else base_cost
            # Useful when contract involves external calls / DeFi / escrow decisions
            exp_value = 0.05 if (complexity.external_calls > 0 or payment_usdc >= 15.0) else 0.00005
            return round(est_cost, 6), round(exp_value, 6)

        if tool_name == "exploit_poc_runner":
            # Verification synthesis + Forge execution has an effective compute + LLM cost
            est_cost = max(0.35, hist_avg_cost) if hist_count > 0 else 0.35
            if complexity.external_calls > 0 or complexity.has_proxy_pattern or complexity.lines_of_code >= 20:
                exp_value = (2.00 + complexity.external_calls * 0.75 + (2.50 if complexity.has_proxy_pattern else 0.0)) * memory_boost
            else:
                exp_value = 0.15  # Lower than cost -> skip on trivial contracts
            return round(est_cost, 6), round(exp_value, 4)

        if tool_name == "subagent_escrow_hire":
            # Peer reviewer bounty ($5 USDC) + gas
            est_cost = max(5.005, hist_avg_cost) if hist_count > 0 else 5.005
            if complexity.has_proxy_pattern or complexity.external_calls >= 2 or complexity.lines_of_code >= 60:
                exp_value = (6.50 + complexity.complexity_score * 0.08) * memory_boost
            else:
                exp_value = 1.50  # Not worth $5 bounty for simple contracts
            return round(est_cost, 6), round(exp_value, 4)

        est_cost = max(base_cost, hist_avg_cost) if hist_count > 0 else base_cost
        return round(est_cost, 6), round(est_cost * 2.0, 4)

    def plan(
        self,
        contract_source: str,
        customer_payment_usd: float,
        requested_depth: Optional[str] = None,
    ) -> ScanPlan:
        """Select scan tier and build a spend-capped tool plan."""
        complexity = analyze_contract_complexity(contract_source)
        budget_cap = round(max(0.0, float(customer_payment_usd)) * self.MAX_SPEND_RATIO, 6)

        # Read historical tier actual costs to avoid picking a tier we cannot afford
        deep_stats = self.db.get_tier_cost_stats("deep")
        std_stats = self.db.get_tier_cost_stats("standard")
        deep_hist_cost = float(deep_stats["avg_actual_cost_usd"]) if deep_stats and deep_stats["job_count"] > 0 else 0.0
        std_hist_cost = float(std_stats["avg_actual_cost_usd"]) if std_stats and std_stats["job_count"] > 0 else 0.0

        # Select target tier from payment + complexity + historical costs
        wants_deep = (
            requested_depth == "deep"
            or complexity.has_proxy_pattern
            or complexity.external_calls >= 3
            or complexity.lines_of_code >= 80
        )
        if customer_payment_usd >= 25.0 and wants_deep and deep_hist_cost <= budget_cap:
            chosen_tier = "deep"
        elif customer_payment_usd >= 14.0 and requested_depth != "quick" and std_hist_cost <= budget_cap:
            chosen_tier = "standard"
        else:
            chosen_tier = "quick"

        # Candidate tools ordered by tier scope
        if chosen_tier == "deep":
            candidates = ["stub_analysis", "price_oracle_lookup", "exploit_poc_runner", "subagent_escrow_hire"]
        elif chosen_tier == "standard":
            candidates = ["stub_analysis", "price_oracle_lookup", "exploit_poc_runner"]
        else:
            candidates = ["stub_analysis", "price_oracle_lookup"]

        # Keep only tools registered in the ToolRegistry
        registered_names = {t["name"] for t in self.tool_registry.list_tools()}
        candidates = [name for name in candidates if name in registered_names]

        planned_cost = 0.0
        selected_tools: List[str] = []
        skipped_tools: List[Dict[str, Any]] = []
        decisions: List[ToolPlanDecision] = []

        for tool_name in candidates:
            est_cost, exp_value = self._estimate_tool_economics(tool_name, complexity, customer_payment_usd)

            if exp_value < est_cost:
                reason = f"Skipped: expected value (${exp_value:.4f}) < estimated cost (${est_cost:.4f})."
                skipped_tools.append({"tool": tool_name, "estimated_cost_usd": est_cost, "expected_value_usd": exp_value, "reason": reason})
                decisions.append(ToolPlanDecision(tool_name, est_cost, exp_value, False, reason))
                continue

            if planned_cost + est_cost > budget_cap:
                reason = f"Skipped: adding ${est_cost:.4f} would exceed 70% payment cap (${budget_cap:.4f})."
                skipped_tools.append({"tool": tool_name, "estimated_cost_usd": est_cost, "expected_value_usd": exp_value, "reason": reason})
                decisions.append(ToolPlanDecision(tool_name, est_cost, exp_value, False, reason))
                continue

            planned_cost = round(planned_cost + est_cost, 6)
            selected_tools.append(tool_name)
            decisions.append(
                ToolPlanDecision(
                    tool_name,
                    est_cost,
                    exp_value,
                    True,
                    f"Included: expected value (${exp_value:.4f}) >= cost (${est_cost:.4f}) within budget.",
                )
            )

        # If deep tier skipped both verification and reviewer due to low complexity/budget, reflect actual tier
        if chosen_tier == "deep" and "subagent_escrow_hire" not in selected_tools and "exploit_poc_runner" not in selected_tools:
            chosen_tier = "quick"
        elif chosen_tier == "deep" and "subagent_escrow_hire" not in selected_tools:
            chosen_tier = "standard"

        min_margin = round(customer_payment_usd - planned_cost, 6)
        return ScanPlan(
            chosen_tier=chosen_tier,
            customer_payment_usd=round(float(customer_payment_usd), 6),
            budget_cap_usd=budget_cap,
            planned_cost_usd=planned_cost,
            min_margin_usd=min_margin,
            complexity=complexity,
            selected_tools=selected_tools,
            skipped_tools=skipped_tools,
            decisions=decisions,
        )
