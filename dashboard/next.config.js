const fs = require("fs");
const path = require("path");

function readSharedBaseSepoliaDeployment() {
  if (process.env.ENV === "test") {
    return "";
  }

  const candidates = [
    path.resolve(__dirname, "../shared/deployments/base-sepolia.json"),
    path.resolve(__dirname, "shared/deployments/base-sepolia.json")
  ];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const contracts = parsed.contracts && typeof parsed.contracts === "object" ? parsed.contracts : parsed;
      // Expose only public non-secret deployment metadata (never private keys)
      return JSON.stringify({
        chainId: typeof parsed.chainId === "number" ? parsed.chainId : 84532,
        rpcUrl: typeof parsed.rpcUrl === "string" ? parsed.rpcUrl : "https://sepolia.base.org",
        explorerUrl: typeof parsed.explorerUrl === "string" ? parsed.explorerUrl : "https://sepolia.basescan.org",
        deployBlock: typeof parsed.deployBlock === "string" ? parsed.deployBlock : "",
        owner: typeof parsed.owner === "string" ? parsed.owner : "",
        agentSessionKeyAddress:
          typeof parsed.agentSessionKeyAddress === "string" ? parsed.agentSessionKeyAddress : "",
        contracts: {
          MockUSDC: contracts.MockUSDC || "",
          AgentWallet: contracts.AgentWallet || "",
          Escrow: contracts.Escrow || "",
          ReputationRegistry: contracts.ReputationRegistry || ""
        }
      });
    } catch {
      // Ignore malformed deployment JSON and use env/defaults
    }
  }
  return "";
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT:
      process.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT || readSharedBaseSepoliaDeployment()
  }
};

module.exports = nextConfig;
