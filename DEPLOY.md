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
   - **Root Directory:** `agent`
   - **Dockerfile Path:** `Dockerfile` (relative to Root Directory `agent/`)
   - **Health Check Path:** `/health`
4. Add Environment Variables (use [agent/.env.example](agent/.env.example) as reference):
   - `ENV=production` *(fail-closed RPC verification; never set `ENV=test` in public deployments)*
   - `RPC_URL=https://sepolia.base.org` *(or your Base Sepolia RPC endpoint)*
   - `CHAIN_ID=84532`
   - `AGENT_WALLET_ADDRESS=<your deployed Base Sepolia AgentWallet address>`
   - `USDC_TOKEN_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e`
   - `ESCROW_CONTRACT_ADDRESS=<your deployed Base Sepolia Escrow address>`
   - `REPUTATION_REGISTRY_ADDRESS=<your deployed Base Sepolia ReputationRegistry address>`
   - `SESSION_KEY=<testnet session private key>` *(optional if running without on-chain escrow tx)*
   - `OWNER_PRIVATE_KEY=<testnet owner private key>` *(optional; needed only for on-chain pause)*
   - `LLM_PROVIDER=anthropic` *(optional; if no `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set, the agent automatically falls back to `FakeLLMClient`)*
   - `ANTHROPIC_API_KEY=<optional>` / `OPENAI_API_KEY=<optional>`
   - `DB_PATH=/tmp/auditagent.db` *(or mount a Render Persistent Disk at `/var/data` and set `DB_PATH=/var/data/auditagent.db`)*
   - `ALLOWED_ORIGINS=http://localhost:3000` *(temporarily; update with your Vercel URL right after Step 2)*
5. Deploy and copy your Render URL (for example `https://auditagent-api.onrender.com`).

> **Note on SQLite persistence:** On Render's free tier, local disk is ephemeral across restarts/redeploys. Attach a persistent disk and point `DB_PATH` to it if you want job history and claimed `tx_hash` replay protection to survive redeploys.

---

## 2. Deploy the Dashboard on Vercel

1. In Vercel, click **Add New -> Project** and import the same GitHub repository.
2. Configure the project settings:
   - **Framework Preset:** `Next.js`
   - **Root Directory:** `dashboard`
3. Add Environment Variables (use [dashboard/.env.example](dashboard/.env.example) as reference):
   - `NEXT_PUBLIC_API_URL=https://auditagent-api.onrender.com` *(your Render URL from Step 1, no trailing slash)*
   - `NEXT_PUBLIC_CHAIN_ID=84532`
   - `NEXT_PUBLIC_USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e`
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
