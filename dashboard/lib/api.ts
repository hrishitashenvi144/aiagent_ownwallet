import { SAMPLE_REPORT } from "./sampleData";
import {
  mockCreateJob,
  mockGetJob,
  mockGetPnL,
  mockGetReport,
  mockGetStatus,
  mockGetTraces,
  mockPaymentRequired,
  mockQuote,
  mockSetPaused
} from "./mockData";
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

const RAW_API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_AGENT_API_URL ||
  "http://localhost:8000";
export const API_BASE = RAW_API_BASE.replace(/\/+$/, "");
const USE_MOCK_ONLY = process.env.NEXT_PUBLIC_USE_MOCK === "true";

export interface ApiResult<T> {
  data: T;
  isMock: boolean;
}

export class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (typeof body?.error === "string") return body.error;
  } catch {
    // ignore non-JSON errors
  }
  return fallback;
}

export async function requestQuote(
  contractSource: string,
  scanDepth: ScanDepth
): Promise<ApiResult<QuoteResponse>> {
  if (USE_MOCK_ONLY) {
    return { data: mockQuote(contractSource, scanDepth), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contract_source: contractSource, scan_depth: scanDepth })
    });
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Unable to calculate quote."));
    }
    return { data: (await res.json()) as QuoteResponse, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockQuote(contractSource, scanDepth), isMock: true };
  }
}

export async function initiateX402Payment(payload: {
  customer_address: string;
  contract_source: string;
  scan_depth: ScanDepth;
}): Promise<ApiResult<PaymentRequiredPayload>> {
  if (USE_MOCK_ONLY) {
    return { data: mockPaymentRequired(payload.scan_depth), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (res.status === 402) {
      return { data: (await res.json()) as PaymentRequiredPayload, isMock: false };
    }
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Agent is not accepting jobs right now."));
    }
    const created = (await res.json()) as PaymentRequiredPayload;
    return { data: created, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockPaymentRequired(payload.scan_depth), isMock: true };
  }
}

export async function submitPaidJob(payload: {
  customer_address: string;
  contract_source: string;
  scan_depth: ScanDepth;
  tx_hash: string;
}): Promise<ApiResult<JobRecord>> {
  if (USE_MOCK_ONLY) {
    return { data: mockCreateJob(payload), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/jobs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Payment-Proof": payload.tx_hash
      },
      body: JSON.stringify({
        customer_address: payload.customer_address,
        contract_source: payload.contract_source,
        scan_depth: payload.scan_depth
      })
    });
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Payment verification or job submission failed."));
    }
    return { data: (await res.json()) as JobRecord, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockCreateJob(payload), isMock: true };
  }
}

export async function fetchJob(jobId: string): Promise<ApiResult<JobRecord>> {
  if (USE_MOCK_ONLY) {
    const found = mockGetJob(jobId);
    if (!found) throw new ApiHttpError(404, "Scan not found.");
    return { data: found, isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}`);
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Could not load scan status."));
    }
    return { data: (await res.json()) as JobRecord, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    const found = mockGetJob(jobId);
    if (!found) throw new ApiHttpError(404, "Agent API is offline and this scan is not in local cache.");
    return { data: found, isMock: true };
  }
}

export async function fetchReport(jobId: string): Promise<ApiResult<Report>> {
  if (jobId === "sample") {
    return { data: SAMPLE_REPORT, isMock: false };
  }
  if (USE_MOCK_ONLY) {
    const rep = mockGetReport(jobId);
    if (!rep) throw new ApiHttpError(404, "Report not found.");
    return { data: rep, isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/report`);
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Report is not available yet."));
    }
    return { data: (await res.json()) as Report, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    const rep = mockGetReport(jobId);
    if (!rep) throw new ApiHttpError(404, "Report not found.");
    return { data: rep, isMock: true };
  }
}

export async function fetchJobTrace(jobId: string): Promise<ApiResult<StepTrace[]>> {
  if (USE_MOCK_ONLY) {
    return { data: mockGetTraces(jobId), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/trace`);
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Could not load execution trace."));
    }
    return { data: (await res.json()) as StepTrace[], isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockGetTraces(jobId), isMock: true };
  }
}

export async function fetchAgentStatus(): Promise<ApiResult<AgentStatus>> {
  if (USE_MOCK_ONLY) {
    return { data: mockGetStatus(), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/agent/status`);
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Could not load wallet status."));
    }
    return { data: (await res.json()) as AgentStatus, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockGetStatus(), isMock: true };
  }
}

export async function fetchAgentPnL(): Promise<ApiResult<AgentPnL>> {
  if (USE_MOCK_ONLY) {
    return { data: mockGetPnL(), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/agent/pnl`);
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Could not load revenue metrics."));
    }
    return { data: (await res.json()) as AgentPnL, isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockGetPnL(), isMock: true };
  }
}

export async function pauseAgent(signature = "owner-dashboard"): Promise<ApiResult<{ status: string; is_paused: boolean }>> {
  if (USE_MOCK_ONLY) {
    return { data: mockSetPaused(true), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/owner/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: true, signature })
    });
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Failed to pause the agent."));
    }
    return { data: await res.json(), isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockSetPaused(true), isMock: true };
  }
}

export async function unpauseAgent(signature = "owner-dashboard"): Promise<ApiResult<{ status: string; is_paused: boolean }>> {
  if (USE_MOCK_ONLY) {
    return { data: mockSetPaused(false), isMock: true };
  }
  try {
    const res = await fetch(`${API_BASE}/owner/unpause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: false, signature })
    });
    if (!res.ok) {
      throw new ApiHttpError(res.status, await parseErrorMessage(res, "Failed to unpause the agent."));
    }
    return { data: await res.json(), isMock: false };
  } catch (err) {
    if (err instanceof ApiHttpError) throw err;
    return { data: mockSetPaused(false), isMock: true };
  }
}
