#!/usr/bin/env node
/**
 * Syncs public Base Sepolia deployment metadata from shared/deployments/base-sepolia.json
 * into dashboard/lib/base-sepolia.json so the dashboard builds self-contained on Vercel
 * when Root Directory is set to "dashboard".
 * Never fails if shared/ is absent (e.g., sparse Vercel checkout) and never copies secrets.
 */

const fs = require("fs");
const path = require("path");

const SOURCE_PATH = path.resolve(__dirname, "../../shared/deployments/base-sepolia.json");
const TARGET_PATH = path.resolve(__dirname, "../lib/base-sepolia.json");

function sanitizeManifest(parsed) {
  const contracts =
    parsed.contracts && typeof parsed.contracts === "object" ? parsed.contracts : parsed;
  return {
    chainId: typeof parsed.chainId === "number" ? parsed.chainId : 84532,
    rpcUrl: typeof parsed.rpcUrl === "string" ? parsed.rpcUrl : "https://sepolia.base.org",
    explorerUrl:
      typeof parsed.explorerUrl === "string"
        ? parsed.explorerUrl
        : "https://sepolia.basescan.org",
    deployBlock: typeof parsed.deployBlock === "string" ? parsed.deployBlock : "",
    owner: typeof parsed.owner === "string" ? parsed.owner : "",
    agentSessionKeyAddress:
      typeof parsed.agentSessionKeyAddress === "string"
        ? parsed.agentSessionKeyAddress
        : "",
    contracts: {
      MockUSDC: contracts.MockUSDC || "",
      AgentWallet: contracts.AgentWallet || "",
      Escrow: contracts.Escrow || "",
      ReputationRegistry: contracts.ReputationRegistry || ""
    }
  };
}

function main() {
  if (!fs.existsSync(SOURCE_PATH)) {
    if (!fs.existsSync(TARGET_PATH)) {
      console.error("Missing both shared/deployments/base-sepolia.json and dashboard/lib/base-sepolia.json");
      process.exit(1);
    }
    console.log("[sync-deployments] shared/ absent; using bundled dashboard/lib/base-sepolia.json");
    return;
  }

  const parsed = JSON.parse(fs.readFileSync(SOURCE_PATH, "utf8"));
  const sanitized = sanitizeManifest(parsed);
  const formatted = JSON.stringify(sanitized, null, 2) + "\n";

  const existing = fs.existsSync(TARGET_PATH) ? fs.readFileSync(TARGET_PATH, "utf8") : "";
  if (existing !== formatted) {
    fs.writeFileSync(TARGET_PATH, formatted, "utf8");
    console.log("[sync-deployments] Updated dashboard/lib/base-sepolia.json from shared manifest.");
  } else {
    console.log("[sync-deployments] dashboard/lib/base-sepolia.json is up to date.");
  }
}

main();
