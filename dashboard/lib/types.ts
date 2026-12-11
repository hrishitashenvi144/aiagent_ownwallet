export type ScanDepth = "quick" | "standard" | "deep";

export type Severity = "Critical" | "High" | "Medium" | "Low" | "Informational";

export type JobStatus =
  | "created"
  | "quoted"
  | "paid"
  | "analyzing"
  | "delivered"
  | "failed"
  | "refunded";

export interface QuoteResponse {
  quote_id: string;
  job_id: string;
  scan_depth: ScanDepth;
  price_usdc: number;
  price_raw: string;
  estimated_time_seconds: number;
  expires_at: string;
  payment_recipient: string;
}

export interface PaymentRequiredPayload {
  error: string;
  job_id: string;
  required_amount_usdc: number;
  required_amount_raw: string;
  payment_address: string;
  payment_token: string;
  instructions: string;
}

export interface JobRecord {
  job_id: string;
  status: JobStatus;
  customer_address: string;
  contract_source?: string;
  scan_depth: ScanDepth;
  quote_amount: string;
  tx_hash: string | null;
  created_at: string;
  updated_at: string;
  error_message?: string | null;
}

export interface FindingLocation {
  file: string;
  contract_name?: string;
  function_name?: string;
  start_line: number;
  end_line: number;
}

export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  confidence: "High" | "Medium" | "Low";
  location: FindingLocation;
  evidence: string;
  explanation: string;
  suggested_fix: string;
  tool_source: string;
  verified: boolean;
  poc_path?: string;
}

export interface Report {
  job_id: string;
  timestamp: string;
  scan_depth: ScanDepth;
  target_contract: string;
  summary: {
    risk_score: number;
    total_critical: number;
    total_high: number;
    total_medium: number;
    total_low: number;
    total_informational: number;
    total_verified?: number;
  };
  findings: Finding[];
  triage_notes: string;
  agent_execution_summary?: {
    total_steps: number;
    total_tokens: number;
    total_cost_usd: number;
    tools_executed: string[];
    trace_available: boolean;
  };
  second_opinion?: {
    reviewer_address: string;
    escrow_id: string;
    consensus_score: number;
    notes: string;
  };
}

export interface StepTrace {
  step_number: number;
  state: "PLAN" | "ACT" | "OBSERVE" | "REPLAN" | "VERIFY" | "COMPLETE" | "TERMINATE_LIMIT_EXCEEDED";
  tool_call?: string | null;
  tool_input?: Record<string, unknown> | null;
  tool_output?: Record<string, unknown> | null;
  latency_ms: number;
  cost_usd: number;
  tokens_used?: number | null;
  model_routed?: string | null;
  rationale: string;
  timestamp: string;
}

export interface AgentStatus {
  status: string;
  wallet_address: string;
  usdc_balance: string;
  daily_spent: string;
  daily_limit: string;
  is_paused: boolean;
  active_jobs_count: number;
  uptime_seconds: number;
  per_tx_cap?: string;
  reserve_balance?: string;
  session_key_expires_at?: string;
}

export interface JobPnLItem {
  job_id: string;
  scan_depth: ScanDepth;
  status: string;
  revenue_usdc: number;
  cost_usd: number;
  profit_usd: number;
  created_at: string;
}

export interface AgentPnL {
  total_jobs: number;
  total_revenue_usdc: number;
  total_cost_usd: number;
  total_profit_usd: number;
  profit_margin_pct: number;
  jobs: JobPnLItem[];
}
