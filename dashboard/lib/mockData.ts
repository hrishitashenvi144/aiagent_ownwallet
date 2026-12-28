import { BASE_SEPOLIA_DEPLOYMENT, ZERO_ADDRESS } from "./deployments";
import {
  AgentPnL,
  AgentStatus,
  JobRecord,
  PaymentRequiredPayload,
  QuoteResponse,
  Report,
  ScanDepth,
  StepTrace
} from "./types";

const BASE_WALLET =
  BASE_SEPOLIA_DEPLOYMENT.agentWalletAddress !== ZERO_ADDRESS
    ? BASE_SEPOLIA_DEPLOYMENT.agentWalletAddress
    : "0x1234567890abcdef1234567890abcdef12345678";
const BASE_USDC = BASE_SEPOLIA_DEPLOYMENT.usdcAddress;

const now = Date.now();
const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();
const daysFromNow = (d: number) => new Date(now + d * 86_400_000).toISOString();

const TIER_PRICING: Record<ScanDepth, { price: number; raw: string; time: number }> = {
  quick: { price: 10.0, raw: "10000000", time: 45 },
  standard: { price: 15.0, raw: "15000000", time: 120 },
  deep: { price: 30.0, raw: "30000000", time: 300 }
};

export interface MockStateStore {
  isPaused: boolean;
  jobs: Record<string, JobRecord>;
  reports: Record<string, Report>;
  traces: Record<string, StepTrace[]>;
  pnlJobs: AgentPnL["jobs"];
}

const seedJobId = "demo-9a4b7c21-8e1f-4d30-a1b2-c3d4e5f60708";
const seedJobId2 = "demo-3c7f1082-51a4-4f22-910b-22446688aabb";

const SEED_REPORT_1: Report = {
  job_id: seedJobId,
  timestamp: minsAgo(14),
  scan_depth: "deep",
  target_contract: "TreasuryVault",
  summary: {
    risk_score: 69.0,
    total_critical: 1,
    total_high: 1,
    total_medium: 0,
    total_low: 1,
    total_informational: 0,
    total_verified: 1
  },
  findings: [
    {
      id: "SWC-107-001",
      title: "Reentrancy in withdraw()",
      severity: "Critical",
      confidence: "High",
      location: {
        file: "TreasuryVault.sol",
        contract_name: "TreasuryVault",
        function_name: "withdraw(uint256)",
        start_line: 21,
        end_line: 29
      },
      evidence: "(bool ok, ) = msg.sender.call{value: balance}(\"\"); balances[msg.sender] = 0;",
      explanation:
        "ETH is sent to msg.sender before resetting their recorded balance, allowing a receiving contract to re-enter withdraw() recursively.",
      suggested_fix:
        "Zero out balances[msg.sender] before making the external call, and add OpenZeppelin ReentrancyGuard.",
      tool_source: "slither",
      verified: true,
      poc_path: "test/PoCReentrancy.t.sol"
    },
    {
      id: "ACC-002",
      title: "Missing slippage floor on swap execution",
      severity: "High",
      confidence: "Low",
      location: {
        file: "TreasuryVault.sol",
        contract_name: "TreasuryVault",
        function_name: "rebalance(uint256)",
        start_line: 44,
        end_line: 52
      },
      evidence: "router.swapExactTokens(amountIn, 0, path, address(this), deadline);",
      explanation:
        "Passing 0 as minimum output amount exposes rebalancing transactions to sandwich attacks when liquidity is thin.",
      suggested_fix: "Require a non-zero minAmountOut validated against an oracle quote.",
      tool_source: "aderyn",
      verified: false
    },
    {
      id: "SWC-104-003",
      title: "Unchecked return value on fee transfer",
      severity: "Low",
      confidence: "Medium",
      location: {
        file: "TreasuryVault.sol",
        contract_name: "TreasuryVault",
        function_name: "sweepFee()",
        start_line: 61,
        end_line: 64
      },
      evidence: "token.transfer(treasury, fee);",
      explanation:
        "Non-standard ERC-20 tokens may return false rather than reverting on failure.",
      suggested_fix: "Use SafeERC20.safeTransfer instead of raw transfer().",
      tool_source: "slither",
      verified: false
    }
  ],
  triage_notes:
    "Detected 1 exploit-verified Critical reentrancy issue, 1 unverified High slippage risk, and 1 Low unchecked transfer.",
  agent_execution_summary: {
    total_steps: 4,
    total_tokens: 4820,
    total_cost_usd: 5.012,
    tools_executed: ["stub_analysis", "exploit_poc_runner", "subagent_escrow_hire"],
    trace_available: true
  },
  second_opinion: {
    reviewer_address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    escrow_id: "0x7e4c19a0b38f12c9a0d4f891b7c2d3e4f5a60708112233445566778899aabbcc",
    consensus_score: 94,
    notes: "Reviewer concurred on Critical reentrancy finding; escrow released."
  }
};

const SEED_TRACES_1: StepTrace[] = [
  {
    step_number: 1,
    state: "PLAN",
    tool_call: null,
    tool_input: { scan_depth: "deep", remaining_budget_usd: 21.0 },
    tool_output: { action: "call_tool", selected_tool: "stub_analysis" },
    latency_ms: 140,
    cost_usd: 0.001,
    tokens_used: 410,
    model_routed: "claude-3-5-haiku",
    rationale: "Detected payable external calls and balance state; start with static analysis within $21.00 budget cap.",
    timestamp: minsAgo(16)
  },
  {
    step_number: 2,
    state: "ACT",
    tool_call: "stub_analysis",
    tool_input: { scan_depth: "deep" },
    tool_output: { findings_count: 3 },
    latency_ms: 820,
    cost_usd: 0.002,
    tokens_used: 0,
    model_routed: null,
    rationale: "Executed static analyzer inside isolated container.",
    timestamp: minsAgo(16)
  },
  {
    step_number: 3,
    state: "OBSERVE",
    tool_call: null,
    tool_input: { tool_observed: "stub_analysis", findings_in_step: 3 },
    tool_output: { new_findings_observed: 3 },
    latency_ms: 35,
    cost_usd: 0.0,
    tokens_used: 0,
    model_routed: "claude-3-5-haiku",
    rationale: "Observed Critical and High candidates; routing to exploit verification.",
    timestamp: minsAgo(15)
  },
  {
    step_number: 4,
    state: "VERIFY",
    tool_call: "exploit_poc_runner",
    tool_input: { target: "TreasuryVault.withdraw" },
    tool_output: { verified: true, poc_test: "test/PoCReentrancy.t.sol" },
    latency_ms: 1950,
    cost_usd: 0.005,
    tokens_used: 1850,
    model_routed: "claude-3-5-sonnet",
    rationale: "Synthesized and ran Foundry exploit PoC; reentrancy drain confirmed.",
    timestamp: minsAgo(15)
  },
  {
    step_number: 5,
    state: "ACT",
    tool_call: "subagent_escrow_hire",
    tool_input: { bounty_usdc: 5.0, deadline_seconds: 3600 },
    tool_output: { status: "released" },
    latency_ms: 1120,
    cost_usd: 5.004,
    tokens_used: 0,
    model_routed: null,
    rationale: "Locked 5.00 USDC bounty via session key for peer review; released upon delivery.",
    timestamp: minsAgo(14)
  },
  {
    step_number: 6,
    state: "COMPLETE",
    tool_call: null,
    tool_input: { total_steps: 2 },
    tool_output: { total_findings: 3 },
    latency_ms: 90,
    cost_usd: 0.0,
    tokens_used: 260,
    model_routed: "claude-3-5-haiku",
    rationale: "All planned tools executed within 70% cap; report assembled.",
    timestamp: minsAgo(14)
  }
];

function createInitialMockStore(): MockStateStore {
  return {
    isPaused: false,
    jobs: {
      [seedJobId]: {
        job_id: seedJobId,
        status: "delivered",
        customer_address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        scan_depth: "deep",
        quote_amount: "30000000",
        tx_hash: "0x4a7f91c28e3d51a08823c910bb421e77aa551034cc91f8e27d6b5a4c3e2f1098",
        created_at: minsAgo(16),
        updated_at: minsAgo(14),
        error_message: null
      },
      [seedJobId2]: {
        job_id: seedJobId2,
        status: "delivered",
        customer_address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
        scan_depth: "standard",
        quote_amount: "15000000",
        tx_hash: "0x91e23c4011ab2988ef7623a18891d0e4f23a7765bc0123456789abcdef012345",
        created_at: minsAgo(52),
        updated_at: minsAgo(50),
        error_message: null
      }
    },
    reports: {
      [seedJobId]: SEED_REPORT_1,
      [seedJobId2]: {
        ...SEED_REPORT_1,
        job_id: seedJobId2,
        timestamp: minsAgo(50),
        scan_depth: "standard",
        target_contract: "StakingPool",
        summary: {
          risk_score: 0.0,
          total_critical: 0,
          total_high: 0,
          total_medium: 0,
          total_low: 0,
          total_informational: 0,
          total_verified: 0
        },
        findings: [],
        triage_notes: "Automated standard triage completed on StakingPool with 0 findings detected.",
        second_opinion: undefined
      }
    },
    traces: {
      [seedJobId]: SEED_TRACES_1,
      [seedJobId2]: SEED_TRACES_1.slice(0, 3).map((t, i) => ({
        ...t,
        step_number: i + 1,
        timestamp: minsAgo(51)
      }))
    },
    pnlJobs: [
      {
        job_id: seedJobId,
        scan_depth: "deep",
        status: "delivered",
        revenue_usdc: 30.0,
        cost_usd: 5.012,
        profit_usd: 24.988,
        created_at: minsAgo(16)
      },
      {
        job_id: seedJobId2,
        scan_depth: "standard",
        status: "delivered",
        revenue_usdc: 15.0,
        cost_usd: 0.008,
        profit_usd: 14.992,
        created_at: minsAgo(52)
      }
    ]
  };
}

const store: MockStateStore = createInitialMockStore();

export function mockQuote(contractSource: string, scanDepth: ScanDepth): QuoteResponse {
  const base = TIER_PRICING[scanDepth] || TIER_PRICING.standard;
  const lines = contractSource.split("\n").filter((l) => l.trim()).length;
  const surcharge = lines > 80 ? Number(((lines - 80) * 0.04).toFixed(2)) : 0;
  const priceUsdc = Number((base.price + surcharge).toFixed(2));
  const priceRaw = String(Math.round(priceUsdc * 1_000_000));
  return {
    quote_id: `quote-${Math.random().toString(16).slice(2, 10)}`,
    job_id: `mock-${Math.random().toString(16).slice(2, 10)}`,
    scan_depth: scanDepth,
    price_usdc: priceUsdc,
    price_raw: priceRaw,
    estimated_time_seconds: base.time,
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    payment_recipient: BASE_WALLET
  };
}

export function mockPaymentRequired(scanDepth: ScanDepth): PaymentRequiredPayload {
  const base = TIER_PRICING[scanDepth] || TIER_PRICING.standard;
  return {
    error: "Payment Required",
    job_id: `mock-${Math.random().toString(16).slice(2, 10)}`,
    required_amount_usdc: base.price,
    required_amount_raw: base.raw,
    payment_address: BASE_WALLET,
    payment_token: BASE_USDC,
    instructions: `Transfer ${base.price} USDC to payment_address on Base Sepolia.`
  };
}

function extractContractName(source: string): string {
  const match = source.match(/\b(?:contract|interface|library)\s+([A-Za-z_][A-Za-z0-9_]*)/);
  return match ? match[1] : "TargetContract";
}

export function mockCreateJob(payload: {
  customer_address: string;
  contract_source: string;
  scan_depth: ScanDepth;
  tx_hash: string;
}): JobRecord {
  if (store.isPaused) {
    throw new Error("Agent is currently paused by owner override.");
  }

  const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`;
  const quote = mockQuote(payload.contract_source, payload.scan_depth);
  const nowIso = new Date().toISOString();
  const targetName = extractContractName(payload.contract_source);

  const record: JobRecord = {
    job_id: jobId,
    status: "paid",
    customer_address: payload.customer_address,
    contract_source: payload.contract_source,
    scan_depth: payload.scan_depth,
    quote_amount: quote.price_raw,
    tx_hash: payload.tx_hash,
    created_at: nowIso,
    updated_at: nowIso,
    error_message: null
  };

  store.jobs[jobId] = record;

  const hasReentrancy = /call\s*\{|\.call\(/.test(payload.contract_source);
  const findings = hasReentrancy
    ? [
        {
          ...SEED_REPORT_1.findings[0],
          location: {
            ...SEED_REPORT_1.findings[0].location,
            file: `${targetName}.sol`,
            contract_name: targetName
          }
        },
        {
          ...SEED_REPORT_1.findings[2],
          location: {
            ...SEED_REPORT_1.findings[2].location,
            file: `${targetName}.sol`,
            contract_name: targetName
          }
        }
      ]
    : [];

  const costUsd = payload.scan_depth === "deep" ? 5.012 : payload.scan_depth === "standard" ? 0.009 : 0.003;

  store.reports[jobId] = {
    job_id: jobId,
    timestamp: nowIso,
    scan_depth: payload.scan_depth,
    target_contract: targetName,
    summary: {
      risk_score: hasReentrancy ? 44.0 : 0.0,
      total_critical: hasReentrancy ? 1 : 0,
      total_high: 0,
      total_medium: 0,
      total_low: hasReentrancy ? 1 : 0,
      total_informational: 0,
      total_verified: hasReentrancy ? 1 : 0
    },
    findings,
    triage_notes: hasReentrancy
      ? `Automated ${payload.scan_depth} triage on ${targetName} confirmed 1 Critical reentrancy issue via Foundry PoC.`
      : `Automated ${payload.scan_depth} triage completed on ${targetName} with 0 issues detected.`,
    agent_execution_summary: {
      total_steps: payload.scan_depth === "deep" ? 4 : 2,
      total_tokens: 1820,
      total_cost_usd: costUsd,
      tools_executed:
        payload.scan_depth === "deep"
          ? ["stub_analysis", "exploit_poc_runner", "subagent_escrow_hire"]
          : ["stub_analysis"],
      trace_available: true
    }
  };

  store.traces[jobId] = SEED_TRACES_1.map((t, idx) => ({
    ...t,
    step_number: idx + 1,
    timestamp: nowIso
  }));

  store.pnlJobs.unshift({
    job_id: jobId,
    scan_depth: payload.scan_depth,
    status: "delivered",
    revenue_usdc: quote.price_usdc,
    cost_usd: costUsd,
    profit_usd: Number((quote.price_usdc - costUsd).toFixed(4)),
    created_at: nowIso
  });

  // Progress mock status through Paid -> Analyzing -> Delivered over short intervals
  setTimeout(() => {
    if (store.jobs[jobId]) {
      store.jobs[jobId] = { ...store.jobs[jobId], status: "analyzing", updated_at: new Date().toISOString() };
    }
  }, 600);
  setTimeout(() => {
    if (store.jobs[jobId]) {
      store.jobs[jobId] = { ...store.jobs[jobId], status: "delivered", updated_at: new Date().toISOString() };
    }
  }, 1800);

  return record;
}

export function mockGetJob(jobId: string): JobRecord | null {
  return store.jobs[jobId] || null;
}

export function mockGetReport(jobId: string): Report | null {
  return store.reports[jobId] || store.reports[seedJobId] || null;
}

export function mockGetTraces(jobId: string): StepTrace[] {
  return store.traces[jobId] || store.traces[seedJobId] || [];
}

export function mockGetStatus(): AgentStatus {
  const totalRev = store.pnlJobs.reduce((acc, j) => acc + j.revenue_usdc, 0);
  const balanceRaw = Math.round((150 + totalRev) * 1_000_000);
  return {
    status: store.isPaused ? "paused" : "idle",
    wallet_address: BASE_WALLET,
    usdc_balance: String(balanceRaw),
    daily_spent: "9000000", // 9.00 USDC
    daily_limit: "25000000", // 25.00 USDC
    is_paused: store.isPaused,
    active_jobs_count: Object.keys(store.jobs).length,
    uptime_seconds: 1420,
    per_tx_cap: "5000000", // 5.00 USDC
    reserve_balance: "50000000", // 50.00 USDC
    session_key_expires_at: daysFromNow(6)
  };
}

export function mockGetPnL(): AgentPnL {
  const totalRev = Number(store.pnlJobs.reduce((a, j) => a + j.revenue_usdc, 0).toFixed(4));
  const totalCost = Number(store.pnlJobs.reduce((a, j) => a + j.cost_usd, 0).toFixed(4));
  const totalProfit = Number((totalRev - totalCost).toFixed(4));
  return {
    total_jobs: store.pnlJobs.length,
    total_revenue_usdc: totalRev,
    total_cost_usd: totalCost,
    total_profit_usd: totalProfit,
    profit_margin_pct: totalRev > 0 ? Number(((totalProfit / totalRev) * 100).toFixed(1)) : 0,
    jobs: [...store.pnlJobs]
  };
}

export function mockSetPaused(paused: boolean): { status: string; is_paused: boolean } {
  store.isPaused = paused;
  return {
    status: paused ? "paused" : "active",
    is_paused: paused
  };
}
