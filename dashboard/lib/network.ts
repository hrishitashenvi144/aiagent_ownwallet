export const BASE_SEPOLIA_CHAIN_ID = 84532;

export const KNOWN_CHAIN_NAMES: Record<number, string> = {
  1: "Ethereum Mainnet",
  10: "OP Mainnet",
  56: "BNB Smart Chain",
  137: "Polygon",
  8453: "Base",
  84532: "Base Sepolia",
  31337: "Local Anvil",
  42161: "Arbitrum One",
  11155111: "Sepolia"
};

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export const BASE_SEPOLIA_ADD_CHAIN_PARAMS = {
  chainId: "0x14a34", // 84532
  chainName: "Base Sepolia",
  nativeCurrency: {
    name: "Ether",
    symbol: "ETH",
    decimals: 18
  },
  rpcUrls: ["https://sepolia.base.org"],
  blockExplorerUrls: ["https://sepolia.basescan.org"]
} as const;

export function parseChainId(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = trimmed.startsWith("0x") ? Number.parseInt(trimmed, 16) : Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

export function formatChainLabel(
  chainId: number | undefined,
  wagmiChainName?: string
): string {
  if (!chainId) return "Unknown network";
  const name = KNOWN_CHAIN_NAMES[chainId] || wagmiChainName;
  return name ? `${name} (${chainId})` : `Chain ${chainId}`;
}

export function isWrongNetwork(
  isConnected: boolean,
  realChainId: number | undefined,
  targetChainId: number = BASE_SEPOLIA_CHAIN_ID
): boolean {
  return Boolean(isConnected && realChainId !== undefined && realChainId !== targetChainId);
}

export function isUnknownChainError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    const text = String(err ?? "").toLowerCase();
    return (
      text.includes("4902") ||
      text.includes("unrecognized chain") ||
      text.includes("unknown chain") ||
      text.includes("not been added")
    );
  }

  const visited = new Set<object>();
  let current: unknown = err;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    const rec = current as {
      code?: unknown;
      message?: unknown;
      shortMessage?: unknown;
      data?: { originalError?: { code?: unknown } };
      cause?: unknown;
    };
    if (rec.code === 4902 || rec.data?.originalError?.code === 4902) {
      return true;
    }
    const msg = `${typeof rec.shortMessage === "string" ? rec.shortMessage : ""} ${
      typeof rec.message === "string" ? rec.message : ""
    }`.toLowerCase();
    if (
      msg.includes("4902") ||
      msg.includes("unrecognized chain") ||
      msg.includes("unknown chain") ||
      msg.includes("has not been added") ||
      msg.includes("try adding the chain")
    ) {
      return true;
    }
    current = rec.cause;
  }

  return false;
}

export async function switchOrAddTargetChain(options: {
  currentChainId?: number;
  targetChainId?: number;
  switchChain: (args: { chainId: number }) => Promise<unknown>;
  getProvider?: () => Promise<Eip1193Provider | null | undefined>;
  readChainId?: () => Promise<number | undefined>;
}): Promise<number> {
  const targetChainId = options.targetChainId ?? BASE_SEPOLIA_CHAIN_ID;
  const liveBefore = (await options.readChainId?.()) ?? options.currentChainId;

  if (liveBefore === targetChainId) {
    return targetChainId;
  }

  try {
    await options.switchChain({ chainId: targetChainId });
  } catch (err) {
    if (!isUnknownChainError(err)) {
      throw err;
    }

    const provider = await options.getProvider?.();
    if (!provider || typeof provider.request !== "function") {
      throw err;
    }

    await provider.request({
      method: "wallet_addEthereumChain",
      params: [BASE_SEPOLIA_ADD_CHAIN_PARAMS]
    });

    // Ensure wallet actually switches after adding the chain
    const afterAdd = await options.readChainId?.();
    if (afterAdd !== targetChainId) {
      await options.switchChain({ chainId: targetChainId });
    }
  }

  const liveAfter = await options.readChainId?.();
  if (liveAfter !== undefined && liveAfter !== targetChainId) {
    throw new Error(
      `Wallet is still on ${formatChainLabel(liveAfter)}. Switch MetaMask to Base Sepolia (${targetChainId}) and try again.`
    );
  }

  return targetChainId;
}
