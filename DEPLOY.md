# AuditAgent Deployment Guide (Testnet Only)

Deploy the FastAPI Agent service on **Render** (Docker) and the Next.js Dashboard on **Vercel**.

> **Safety reminder:** Testnet only (Base Sepolia, Chain ID `84532`). Never put mainnet RPCs, real private keys, or real funds into environment variables.

---

## 1. Deploy the Agent API on Render

1. Push your branch to GitHub (never commit real `.env` files).
2. In Render, click **New + -> Web Service** and connect your GitHub repository.
3. Configure the service settings:
   - **Language / Runtime:** `Docker`
   - **Branch:** your active branch (or `main` once merged)
   - **Root Directory:** `.` *(repository root, so the multi-stage build can copy `agent/`, `analysis/`, and `shared/`)*
   - **Dockerfile Path:** `agent/Dockerfile`
   - **Health Check Path:** `/health`
4. Add Environment Variables (use [agent/.env.example](agent/.env.example) as reference):
   - `ENV=production` *(fail-closed RPC verification; never set `ENV=test` in public deployments)*
   - `RPC_URL=https://sepolia.base.org` *(or your Base Sepolia RPC endpoint)*
   - `CHAIN_ID=84532`
   - `ANALYSIS_BACKEND=local` *(set by default in `agent/Dockerfile` because Render cannot run Docker-in-Docker)*
   - `LLM_PROVIDER=groq` *(or omit key to fall back cleanly to `FakeLLMClient`)*
   - `GROQ_API_KEY=<optional groq api key>`
   - `CHEAP_LLM_MODEL=llama-3.1-8b-instant`
   - `STRONG_LLM_MODEL=llama-3.3-70b-versatile`
   - `AGENT_SESSION_KEY=<optional testnet session private key>` *(never put the human OWNER private key on the server; owner pause runs in the browser via MetaMask)*
   - `DATABASE_PATH=/tmp/auditagent.db` *(or mount a Render Persistent Disk at `/var/data` and set `DATABASE_PATH=/var/data/auditagent.db`)*
   - `ALLOWED_ORIGINS=http://localhost:3000` *(temporarily; update with your Vercel URL right after Step 2)*
   - Optional contract overrides: `AGENT_WALLET_ADDRESS`, `USDC_TOKEN_ADDRESS`, `ESCROW_CONTRACT_ADDRESS`, `REPUTATION_REGISTRY_ADDRESS` *(loaded automatically from `shared/deployments/base-sepolia.json` when omitted)*.
5. Deploy and copy your Render URL (for example `https://auditagent-api.onrender.com`).

> **Free-tier caveats:** Free Render instances spin down when idle (30–60s cold starts), reset ephemeral `/tmp/auditagent.db` on redeploy (wiping history & claimed `tx_hash` records unless a Persistent Disk is attached), and have limited RAM (~512 MB) for Slither on large contracts.

---

## 2. Deploy the Dashboard on Vercel

1. In Vercel, click **Add New -> Project** and import the same GitHub repository.
2. Configure the project settings:
   - **Framework Preset:** `Next.js`
   - **Root Directory:** `dashboard`
   - Note: `dashboard/scripts/sync-deployments.js` bundles `dashboard/lib/base-sepolia.json` so Vercel builds work self-contained without accessing `../shared`.
3. Add Environment Variables (use [dashboard/.env.example](dashboard/.env.example) as reference):
   - `NEXT_PUBLIC_API_URL=https://auditagent-api.onrender.com` *(your Render URL from Step 1, no trailing slash)*
   - `NEXT_PUBLIC_CHAIN_ID=84532`
   - `NEXT_PUBLIC_USDC_ADDRESS=0x03b714eC1D140AfaED2aE0b013277291df9B2Ce2`
   - `NEXT_PUBLIC_USE_MOCK=false`
4. Click **Deploy** and copy your Vercel URL (for example `https://auditagent-dashboard.vercel.app`).

---

## 3. Connect CORS & Verify

1. Back in Render **Environment**, set `ALLOWED_ORIGINS` to your Vercel URL (comma-separated if multiple):
   ```text
   ALLOWED_ORIGINS=https://auditagent-dashboard.vercel.app,http://localhost:3000
   ```
   Save changes so Render restarts with the updated allowlist.
2. Verify the API health endpoint:
   ```bash
   curl https://auditagent-api.onrender.com/health
   ```
   Expected response shape (`rpc_reachable` is `true` when Base Sepolia RPC responds, and no secrets appear):
   ```json
   {
     "status": "ok",
     "rpc_reachable": true,
     "chain_id": 84532,
     "block_number": 12345678,
     "llm_mode": "fake",
     "is_paused": false
   }
   ```
3. Open your Vercel URL, confirm the status pill in the sidebar connects without falling back to offline mock mode, and run a test scan on Base Sepolia testnet.
