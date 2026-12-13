export interface DeploymentManifest {
  chainId: number;
  explorerUrl: string;
  usdcAddress: `0x${string}`;
  agentWalletAddress: `0x${string}`;
  escrowAddress: `0x${string}`;
  reputationRegistryAddress: `0x${string}`;
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const FALLBACK_CHAIN_ID = 84532;
const FALLBACK_EXPLORER = "https://sepolia.basescan.org";
const FALLBACK_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;

interface RawDeploymentJson {
  chainId?: number;
  explorerUrl?: string;
  contracts?: Record<string, string | undefined>;
}

function parseInjectedDeployment(): RawDeploymentJson {
  const raw = process.env.NEXT_PUBLIC_BASE_SEPOLIA_DEPLOYMENT;
  if (!raw) return {};
  try {
    return JSON.parse(raw) as RawDeploymentJson;
  } catch {
    return {};
  }
}

function pickAddress(envVal: string | undefined, jsonVal: string | undefined, fallback: `0x${string}`): `0x${string}` {
  const candidate = (envVal || jsonVal || "").trim();
  if (/^0x[a-fA-F0-9]{40}$/.test(candidate)) {
    return candidate as `0x${string}`;
  }
  return fallback;
}

const injected = parseInjectedDeployment();
const contracts = injected.contracts || {};
const envChainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID);

export const BASE_SEPOLIA_DEPLOYMENT: DeploymentManifest = {
  chainId: Number.isFinite(envChainId) && envChainId > 0 ? envChainId : injected.chainId || FALLBACK_CHAIN_ID,
  explorerUrl: (injected.explorerUrl || FALLBACK_EXPLORER).replace(/\/+$/, ""),
  usdcAddress: pickAddress(process.env.NEXT_PUBLIC_USDC_ADDRESS, contracts.MockUSDC, FALLBACK_USDC),
  agentWalletAddress: pickAddress(
    process.env.NEXT_PUBLIC_AGENT_WALLET_ADDRESS,
    contracts.AgentWallet,
    ZERO_ADDRESS
  ),
  escrowAddress: pickAddress(process.env.NEXT_PUBLIC_ESCROW_ADDRESS, contracts.Escrow, ZERO_ADDRESS),
  reputationRegistryAddress: pickAddress(
    process.env.NEXT_PUBLIC_REPUTATION_ADDRESS,
    contracts.ReputationRegistry,
    ZERO_ADDRESS
  )
};

export function isConfiguredAddress(addr: string | undefined | null): addr is `0x${string}` {
  return Boolean(addr && /^0x[a-fA-F0-9]{40}$/.test(addr) && addr.toLowerCase() !== ZERO_ADDRESS);
}

export function getExplorerTxUrl(txHash: string): string {
  return `${BASE_SEPOLIA_DEPLOYMENT.explorerUrl}/tx/${txHash}`;
}
