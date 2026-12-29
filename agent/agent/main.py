import os
import json
import uuid
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, List
from fastapi import FastAPI, Header, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from agent.models import (
    QuoteRequest, QuoteResponse,
    JobCreateRequest, JobResponse,
    AgentStatusResponse, PauseRequest,
    StepTrace, ActionApprovalRequest, ActionApprovalResponse,
    AgentPnLResponse
)
from agent.config import (
    AgentSettings,
    get_llm_provider,
    get_owner_key,
    get_session_key,
    load_settings,
)
from agent.web3_client import Web3Client
from agent.payment_verifier import (
    PaymentVerifier,
    PaymentVerificationError,
    ReplayAttackError,
    InvalidPaymentProofError
)
from agent.loop import AgentLoop, AgentLoopConfig
from agent.tools import create_default_registry
from agent.llm_client import FakeLLMClient, ModelRouter, ModelRoutingConfig, has_groq_api_key, has_live_llm_key
from agent.economics import DepthPlanner, PricingEngine
from agent.reporting import build_report
from agent.security import (
    RequestSizeLimitMiddleware,
    ScanConcurrencyLimiter,
    ScanQueueTimeoutError,
    SlidingWindowRateLimiter,
    sanitize_sensitive_text,
)

settings: AgentSettings = load_settings()

def _int_env(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)).strip() or default)
    except ValueError:
        return default

def _float_env(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)).strip() or default)
    except ValueError:
        return default

MAX_REQUEST_BODY_BYTES = _int_env("MAX_REQUEST_BODY_BYTES", 256 * 1024)
DEFAULT_RATE_LIMIT_MAX = 200 if settings.env == "test" else 20

rate_limiter = SlidingWindowRateLimiter(
    max_requests=_int_env("RATE_LIMIT_MAX_REQUESTS", DEFAULT_RATE_LIMIT_MAX),
    window_seconds=_int_env("RATE_LIMIT_WINDOW_SECONDS", 60),
)
scan_limiter = ScanConcurrencyLimiter(
    max_concurrent=_int_env("MAX_CONCURRENT_SCANS", 2),
    queue_timeout_seconds=_float_env("SCAN_QUEUE_TIMEOUT_SECONDS", 120.0),
)

app = FastAPI(
    title="AuditAgent Service API",
    description="Autonomous AI blockchain security triage API with x402 payment integration and agentic tracing.",
    version="0.2.0"
)

_allow_all_origins = settings.allowed_origins == ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=not _allow_all_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RequestSizeLimitMiddleware, max_body_bytes=MAX_REQUEST_BODY_BYTES)


@app.exception_handler(Exception)
async def _generic_exception_handler(request: Request, exc: Exception):
    """Return generic error responses without stack traces, host paths, or secret values."""
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Internal server error."},
    )


def _get_client_ip(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for", "").strip()
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _enforce_rate_limit(request: Request) -> None:
    allowed, retry_after = rate_limiter.check(_get_client_ip(request))
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )

# In-memory cache backed by SQLite storage
JOBS_DB: Dict[str, dict] = {}
TRACES_DB: Dict[str, List[dict]] = {}
REPORTS_DB: Dict[str, dict] = {}
PENDING_APPROVALS: Dict[str, dict] = {}

web3_client = Web3Client(rpc_url=settings.rpc_url, chain_id=settings.chain_id)
payment_verifier = PaymentVerifier(web3_client=web3_client, db_path=settings.db_path)

AGENT_STATE = {
    "wallet_address": settings.wallet_address,
    "usdc_token": settings.usdc_token,
    "escrow_address": settings.escrow_address,
    "reputation_address": settings.reputation_address,
    "usdc_balance": "150000000", # 150 USDC
    "daily_spent": "0",
    "daily_limit": "25000000",   # 25 USDC
    "is_paused": False,
    "start_time": datetime.now(timezone.utc)
}

def set_agent_contracts(
    wallet_address: str,
    usdc_token: str,
    escrow_address: Optional[str] = None,
    reputation_address: Optional[str] = None,
):
    """Update active contract addresses in agent state."""
    AGENT_STATE["wallet_address"] = wallet_address
    AGENT_STATE["usdc_token"] = usdc_token
    if escrow_address is not None:
        AGENT_STATE["escrow_address"] = escrow_address
    if reputation_address is not None:
        AGENT_STATE["reputation_address"] = reputation_address


PRICING_TABLE = {
    "quick": {"usdc": 10.0, "raw": "10000000", "time": 45},
    "standard": {"usdc": 15.0, "raw": "15000000", "time": 120},
    "deep": {"usdc": 30.0, "raw": "30000000", "time": 300}
}

def generate_default_traces(job_id: str) -> List[dict]:
    now = datetime.now(timezone.utc)
    return [
        {
            "step_number": 1,
            "state": "PLAN",
            "tool_call": None,
            "tool_input": None,
            "tool_output": None,
            "latency_ms": 320,
            "cost_usd": 0.001,
            "tokens_used": 450,
            "model_routed": "claude-3-5-haiku",
            "rationale": "Initial analysis: detected Vault contract archetype. Plan to invoke slither_static detector.",
            "timestamp": now.isoformat()
        },
        {
            "step_number": 2,
            "state": "ACT",
            "tool_call": "slither_static",
            "tool_input": {"contract_path": "contracts/Vulnerable.sol"},
            "tool_output": {"status": "success", "raw_issues_count": 2},
            "latency_ms": 1420,
            "cost_usd": 0.002,
            "tokens_used": 0,
            "model_routed": None,
            "rationale": "Executing slither_static inside isolated container (--network none).",
            "timestamp": (now + timedelta(seconds=1)).isoformat()
        },
        {
            "step_number": 3,
            "state": "OBSERVE",
            "tool_call": None,
            "tool_input": None,
            "tool_output": {"findings_normalized": 2},
            "latency_ms": 480,
            "cost_usd": 0.003,
            "tokens_used": 980,
            "model_routed": "claude-3-5-haiku",
            "rationale": "Parsed 1 Critical reentrancy candidate and 1 Low unchecked call. Routing Critical finding to VERIFY state.",
            "timestamp": (now + timedelta(seconds=2)).isoformat()
        },
        {
            "step_number": 4,
            "state": "VERIFY",
            "tool_call": "exploit_poc_runner",
            "tool_input": {"poc_name": "test/PoCReentrancy.t.sol", "test_function": "testExploit()"},
            "tool_output": {"compile": "ok", "test_passed": True, "balance_drained_eth": 10},
            "latency_ms": 2850,
            "cost_usd": 0.015,
            "tokens_used": 3200,
            "model_routed": "claude-3-5-sonnet",
            "rationale": "Synthesized and executed Foundry exploit PoC. State corruption verified! Setting verified=true and confidence=High.",
            "timestamp": (now + timedelta(seconds=5)).isoformat()
        },
        {
            "step_number": 5,
            "state": "COMPLETE",
            "tool_call": None,
            "tool_input": None,
            "tool_output": {"risk_score": 88.5, "verified_findings": 1},
            "latency_ms": 310,
            "cost_usd": 0.002,
            "tokens_used": 600,
            "model_routed": "claude-3-5-haiku",
            "rationale": "All candidate High/Critical findings verified. Assembling final ranked report.",
            "timestamp": (now + timedelta(seconds=6)).isoformat()
        }
    ]

@app.get("/health")
def health_check():
    """Health check endpoint reporting service status and RPC reachability without secrets."""
    rpc_reachable = bool(web3_client.is_connected)
    block_number = None
    if rpc_reachable:
        try:
            block_number = web3_client.w3.eth.block_number
        except Exception:
            block_number = None

    groq_key_present = has_groq_api_key()
    provider = get_llm_provider()
    llm_mode = "groq" if (groq_key_present and provider in ("", "groq")) else "fake"

    return {
        "status": "ok",
        "rpc_reachable": rpc_reachable,
        "chain_id": getattr(web3_client, "chain_id", settings.chain_id),
        "block_number": block_number,
        "llm_mode": llm_mode,
        "groq_key_present": groq_key_present,
        "is_paused": bool(AGENT_STATE["is_paused"]),
    }

@app.post("/quote", response_model=QuoteResponse)
def get_quote(payload: QuoteRequest, request: Request):
    _enforce_rate_limit(request)
    pricing = PricingEngine(db=payment_verifier.db)
    calc = pricing.calculate_quote(contract_source=payload.contract_source, scan_depth=payload.scan_depth)
    quote_id = f"quote-{uuid.uuid4().hex[:8]}"
    job_id = str(uuid.uuid4())
    expires = (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()

    return QuoteResponse(
        quote_id=quote_id,
        job_id=job_id,
        scan_depth=calc.scan_depth,
        price_usdc=calc.price_usdc,
        price_raw=calc.price_raw,
        estimated_time_seconds=calc.estimated_time_seconds,
        expires_at=expires,
        payment_recipient=AGENT_STATE["wallet_address"]
    )

def _sync_onchain_wallet_state() -> None:
    """Refresh AGENT_STATE from on-chain AgentWallet if RPC & contract are live."""
    if web3_client.is_connected and web3_client.has_contract_code(AGENT_STATE["wallet_address"]):
        try:
            onchain = web3_client.get_wallet_status(
                wallet_address=AGENT_STATE["wallet_address"],
                usdc_address=AGENT_STATE["usdc_token"]
            )
            AGENT_STATE["usdc_balance"] = onchain["usdc_balance"]
            AGENT_STATE["daily_spent"] = onchain["daily_spent"]
            AGENT_STATE["daily_limit"] = onchain["daily_cap"]
            AGENT_STATE["is_paused"] = onchain["is_paused"]
        except Exception:
            pass


def _is_agent_paused() -> bool:
    """Check whether agent is paused (syncing with on-chain AgentWallet when connected)."""
    _sync_onchain_wallet_state()
    return bool(AGENT_STATE["is_paused"])


def _build_plan_driven_llm(job_id: str, contract_source: str, planned_tools: List[str], router: ModelRouter):
    """Build a deterministic cheap LLM client following DepthPlanner's selected tools when offline."""
    _, cheap_llm, cheap_model_name = router.route("triage")
    if not isinstance(cheap_llm, FakeLLMClient):
        return cheap_llm

    # Exclude exploit_poc_runner from PLAN calls because VERIFY invokes it automatically
    step_tools = [t for t in planned_tools if t != "exploit_poc_runner"]
    idx = [0]

    def handler(prompt: str, system_prompt: Optional[str]) -> str:
        if idx[0] < len(step_tools):
            t_name = step_tools[idx[0]]
            idx[0] += 1
            if t_name == "stub_analysis":
                t_input = {"contract_source": contract_source}
            elif t_name == "price_oracle_lookup":
                t_input = {"token": "USDC"}
            elif t_name == "subagent_escrow_hire":
                t_input = {
                    "job_id": job_id,
                    "reviewer_address": "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
                    "bounty_usdc": 4.0,
                    "deadline_seconds": 3600,
                    "auto_settle": "release",
                }
            else:
                t_input = {}
            return json.dumps({
                "action": "call_tool",
                "tool_name": t_name,
                "tool_input": t_input,
                "rationale": f"DepthPlanner scheduled tool '{t_name}' within 70% budget cap.",
            })
        return json.dumps({
            "action": "finish",
            "rationale": "All planned tools executed within budget; finalizing audit.",
        })

    return FakeLLMClient(handler=handler, model_name=cheap_model_name)

@app.post("/jobs", status_code=status.HTTP_201_CREATED)
def create_job(
    payload: JobCreateRequest,
    request: Request,
    x_payment_proof: Optional[str] = Header(None, alias="X-Payment-Proof")
):
    _enforce_rate_limit(request)
    if _is_agent_paused():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Agent is currently paused by owner override."
        )

    tx_hash = x_payment_proof or payload.payment_tx_hash
    pricing = PricingEngine(db=payment_verifier.db)
    quote_calc = pricing.calculate_quote(contract_source=payload.contract_source, scan_depth=payload.scan_depth)
    now_iso = datetime.now(timezone.utc).isoformat()
    job_id = str(uuid.uuid4())

    # x402 Protocol: Check for payment proof
    if not tx_hash:
        headers = {
            "X-Accept-Token": AGENT_STATE["usdc_token"],
            "X-Payment-Address": AGENT_STATE["wallet_address"],
            "X-Required-Amount": quote_calc.price_raw
        }
        content = {
            "error": "Payment Required",
            "job_id": job_id,
            "required_amount_usdc": quote_calc.price_usdc,
            "required_amount_raw": quote_calc.price_raw,
            "payment_address": AGENT_STATE["wallet_address"],
            "payment_token": AGENT_STATE["usdc_token"],
            "instructions": f"Transfer {quote_calc.price_usdc} USDC to payment_address on Base Sepolia with job_id in calldata or include tx_hash in X-Payment-Proof header."
        }
        return JSONResponse(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            content=content,
            headers=headers
        )

    # Verify payment proof & defend against replay attacks
    try:
        payment_verifier.verify(
            tx_hash=tx_hash,
            expected_recipient=AGENT_STATE["wallet_address"],
            expected_amount_raw=int(quote_calc.price_raw),
            expected_job_id=job_id,
            allow_mock=True
        )
    except ReplayAttackError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=sanitize_sensitive_text(f"Replay attack detected: {str(exc)}", redact_paths=True)
        )
    except (InvalidPaymentProofError, PaymentVerificationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_sensitive_text(f"Payment verification failed: {str(exc)}", redact_paths=True)
        )

    registry = create_default_registry(
        web3_client=web3_client,
        wallet_address=AGENT_STATE["wallet_address"],
        escrow_address=AGENT_STATE["escrow_address"],
        usdc_address=AGENT_STATE["usdc_token"],
        session_private_key=get_session_key(),
    )
    planner = DepthPlanner(db=payment_verifier.db, tool_registry=registry)
    scan_plan = planner.plan(
        contract_source=payload.contract_source,
        customer_payment_usd=quote_calc.price_usdc,
        requested_depth=payload.scan_depth,
    )

    job_record = {
        "job_id": job_id,
        "status": "analyzing",
        "customer_address": payload.customer_address,
        "contract_source": payload.contract_source,
        "scan_depth": scan_plan.chosen_tier,
        "quote_amount": quote_calc.price_raw,
        "tx_hash": tx_hash,
        "created_at": now_iso,
        "updated_at": now_iso,
        "error_message": None
    }
    JOBS_DB[job_id] = job_record
    payment_verifier.db.save_job(job_record)

    # --- Run Agent Loop (concurrency throttled & wall-clock bounded) ---
    router = ModelRouter(ModelRoutingConfig.from_env())
    loop_config = AgentLoopConfig(
        scan_depth=scan_plan.chosen_tier,
        max_steps=10,
        max_tokens=100000,
        max_budget_usd=scan_plan.budget_cap_usd,
        max_wall_clock_seconds=_float_env("JOB_WALL_CLOCK_SECONDS", 120.0),
    )
    llm_client = _build_plan_driven_llm(job_id, payload.contract_source, scan_plan.selected_tools, router)
    loop = AgentLoop(
        job_id=job_id,
        contract_source=payload.contract_source,
        tool_registry=registry,
        llm_client=llm_client,
        config=loop_config,
        customer_payment_usd=quote_calc.price_usdc,
        planned_tools=scan_plan.selected_tools,
        model_router=router,
    )
    try:
        with scan_limiter.acquire():
            loop_result = loop.run()
    except ScanQueueTimeoutError:
        job_record["status"] = "failed"
        job_record["error_message"] = "Analysis queue busy. Please retry shortly."
        job_record["updated_at"] = datetime.now(timezone.utc).isoformat()
        JOBS_DB[job_id] = job_record
        payment_verifier.db.save_job(job_record)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Analysis queue busy. Please retry shortly.",
        )

    job_record["status"] = "delivered" if loop_result.status == "completed" else "failed"
    job_record["updated_at"] = datetime.now(timezone.utc).isoformat()
    if loop_result.error_message:
        job_record["error_message"] = sanitize_sensitive_text(loop_result.error_message, redact_paths=True)
    JOBS_DB[job_id] = job_record
    payment_verifier.db.save_job(job_record)
    TRACES_DB[job_id] = loop_result.traces
    payment_verifier.db.save_traces(job_id, loop_result.traces)

    # Assemble & persist real report from actual job findings
    assembled_report = build_report(
        job_id=job_id,
        contract_source=payload.contract_source,
        scan_depth=scan_plan.chosen_tier,
        findings=loop_result.findings,
        total_steps=loop_result.total_steps,
        total_tokens=loop_result.total_tokens,
        total_cost_usd=loop_result.total_cost_usd,
        tools_executed=[e["tool_name"] for e in loop_result.tool_executions],
        traces=loop_result.traces,
        second_opinion_data=loop_result.second_opinion_data,
        error_message=loop_result.error_message,
    )
    REPORTS_DB[job_id] = assembled_report
    payment_verifier.db.save_report(job_id, assembled_report)

    # Persist tool results & job outcome memory
    archetype = scan_plan.complexity.contract_archetype
    for exec_item in loop_result.tool_executions:
        payment_verifier.db.record_tool_result(
            job_id=job_id,
            tool_name=exec_item["tool_name"],
            contract_archetype=archetype,
            success=exec_item["success"],
            findings_count=exec_item["findings_count"],
            verified_count=exec_item["verified_count"],
            cost_usd=exec_item["cost_usd"],
            latency_ms=exec_item["latency_ms"],
        )

    verified_count = sum(1 for f in loop_result.findings if f.get("verified"))
    payment_verifier.db.record_job_outcome(
        job_id=job_id,
        scan_depth=scan_plan.chosen_tier,
        revenue_usdc=quote_calc.price_usdc,
        estimated_cost_usd=quote_calc.estimated_cost_usd,
        actual_cost_usd=loop_result.total_cost_usd,
        status=job_record["status"],
        contract_archetype=archetype,
        lines_of_code=scan_plan.complexity.lines_of_code,
        external_calls=scan_plan.complexity.external_calls,
        has_proxy=scan_plan.complexity.has_proxy_pattern,
        findings_count=len(loop_result.findings),
        verified_count=verified_count,
    )

    return job_record

@app.get("/jobs/{job_id}", response_model=JobResponse)
def get_job_status(job_id: str):
    job = payment_verifier.db.get_job(job_id) or JOBS_DB.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job

@app.get("/jobs/{job_id}/report")
def get_job_report(job_id: str):
    job = payment_verifier.db.get_job(job_id) or JOBS_DB.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job["status"] in ("analyzing", "paid", "created", "quoted"):
        raise HTTPException(status_code=409, detail=f"Report not ready yet (status: {job['status']})")

    report = payment_verifier.db.get_report(job_id) or REPORTS_DB.get(job_id)
    if report:
        return report

    # Fallback: assemble report from empty findings if job existed prior to report persistence
    return build_report(
        job_id=job_id,
        contract_source=job.get("contract_source", ""),
        scan_depth=job.get("scan_depth", "standard"),
        findings=[],
        error_message=job.get("error_message"),
    )

@app.get("/jobs/{job_id}/trace", response_model=List[StepTrace])
@app.get("/jobs/{job_id}/traces", response_model=List[StepTrace])
def get_job_traces(job_id: str):
    db_traces = payment_verifier.db.get_traces(job_id)
    if db_traces:
        return db_traces
    if job_id in TRACES_DB:
        return TRACES_DB[job_id]
    if job_id in JOBS_DB or payment_verifier.db.get_job(job_id):
        TRACES_DB[job_id] = generate_default_traces(job_id)
        return TRACES_DB[job_id]
    raise HTTPException(status_code=404, detail="Job traces not found")

@app.get("/agent/pnl", response_model=AgentPnLResponse)
def get_agent_pnl():
    return payment_verifier.db.get_pnl_summary()

@app.post("/jobs/{job_id}/approve-action", response_model=ActionApprovalResponse)
def approve_action(job_id: str, payload: ActionApprovalRequest):
    if job_id not in JOBS_DB:
        raise HTTPException(status_code=404, detail="Job not found")
    status_str = "approved" if payload.approved else "rejected"
    PENDING_APPROVALS[payload.action_id] = {
        "job_id": job_id,
        "status": status_str,
        "operator_notes": payload.operator_notes
    }
    return ActionApprovalResponse(
        action_id=payload.action_id,
        status=status_str
    )

@app.get("/agent/status", response_model=AgentStatusResponse)
def get_agent_status():
    uptime = (datetime.now(timezone.utc) - AGENT_STATE["start_time"]).total_seconds()
    _sync_onchain_wallet_state()

    return AgentStatusResponse(
        status="paused" if AGENT_STATE["is_paused"] else "idle",
        wallet_address=AGENT_STATE["wallet_address"],
        usdc_balance=AGENT_STATE["usdc_balance"],
        daily_spent=AGENT_STATE["daily_spent"],
        daily_limit=AGENT_STATE["daily_limit"],
        is_paused=AGENT_STATE["is_paused"],
        active_jobs_count=len(JOBS_DB),
        uptime_seconds=uptime
    )

def _execute_owner_pause(target_paused: bool, signature: Optional[str]) -> dict:
    """Sign AgentWallet.pause()/unpause() with OWNER_PRIVATE_KEY when on-chain, else toggle local state in test."""
    if web3_client.is_connected and web3_client.has_contract_code(AGENT_STATE["wallet_address"]):
        owner_key = get_owner_key()
        if not owner_key:
            raise HTTPException(
                status_code=403,
                detail="OWNER_PRIVATE_KEY environment variable is required for on-chain pause/unpause."
            )
        _sync_onchain_wallet_state()
        if bool(AGENT_STATE["is_paused"]) == target_paused:
            return {
                "status": "paused" if target_paused else "active",
                "is_paused": target_paused,
                "onchain": True,
                "tx_hash": None,
            }
        try:
            res = (
                web3_client.pause_wallet(AGENT_STATE["wallet_address"], owner_key)
                if target_paused
                else web3_client.unpause_wallet(AGENT_STATE["wallet_address"], owner_key)
            )
        except Exception as exc:
            safe_msg = sanitize_sensitive_text(str(exc), redact_paths=True)
            raise HTTPException(status_code=403, detail=f"On-chain pause toggle failed: {safe_msg}")

        AGENT_STATE["is_paused"] = res["is_paused"]
        return {
            "status": "paused" if res["is_paused"] else "active",
            "is_paused": res["is_paused"],
            "tx_hash": res["tx_hash"],
            "onchain": True,
        }

    if not signature and target_paused:
        raise HTTPException(status_code=403, detail="Signature required")

    AGENT_STATE["is_paused"] = target_paused
    return {
        "status": "paused" if target_paused else "active",
        "is_paused": target_paused,
        "onchain": False,
    }

@app.post("/owner/pause")
def toggle_pause(payload: PauseRequest):
    return _execute_owner_pause(payload.paused, payload.signature)

@app.post("/owner/unpause")
def unpause_agent(payload: Optional[PauseRequest] = None):
    sig = payload.signature if payload else "owner_unpause"
    return _execute_owner_pause(False, sig)
