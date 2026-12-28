# AuditAgent Core Service (Person 3)

This package contains the core FastAPI application orchestrating job lifecycle, x402 payment requirements, on-chain Base Sepolia verification via `web3.py`, SQLite job persistence, and the autonomous economic brain.

## Endpoints Implemented
- `POST /quote`: Calculate dynamic USDC price quote.
- `POST /jobs`: Create audit job. Emits HTTP 402 ("Payment Required") when unverified; verifies `X-Payment-Proof` header.
- `GET /jobs/{id}`: Fetch job lifecycle status (`created`, `quoted`, `paid`, `analyzing`, `delivered`, `failed`).
- `GET /jobs/{id}/report`: Fetch ranked security triage report.
- `GET /agent/status`: Fetch treasury balance, daily allowance, active jobs, and pause state.
- `POST /owner/pause`: Owner signature verification to toggle emergency stop.

## Running Locally
```bash
# Run FastAPI server locally on port 8000
uvicorn agent.main:app --host 0.0.0.0 --port 8000 --reload

# Run tests
pytest tests/ -v
```

## Scanner Modes
- `ENV=test`: uses deterministic stub findings (`stub_analysis_handler`) and simulated PoC verification for fast offline unit tests.
- `ENV=production` (default): invokes `analysis.runner.run_analysis` inside an isolated `--network none` Docker container (`auditagent-analysis-sandbox:latest`), normalizes findings against `shared/schemas/finding.json`, runs deterministic offline triage, and runs Foundry PoC verification when a PoC template matches. Scanner errors or timeouts fail the job safely and record the error in `StepTrace`.
