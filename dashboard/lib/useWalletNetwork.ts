"use client";

import { useCallback, useEffect, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import {
  Eip1193Provider,
  formatChainLabel,
  isWrongNetwork,
  parseChainId,
  switchOrAddTargetChain
} from "./network";
import { TARGET_CHAIN_ID } from "./wagmi";

export function useWalletNetwork() {
  const { address, isConnected, chainId: accountChainId, chain: accountChain, connector } =
    useAccount();
  const { switchChainAsync, isPending: isSwitchingChain } = useSwitchChain();
  const [providerChainId, setProviderChainId] = useState<number | undefined>(undefined);

  const getProvider = useCallback(async (): Promise<Eip1193Provider | null> => {
    if (connector && typeof connector.getProvider === "function") {
      try {
        const prov = (await connector.getProvider()) as Eip1193Provider | undefined;
        if (prov && typeof prov.request === "function") return prov;
      } catch {
        // Fallback to injected window.ethereum below
      }
    }
    if (typeof window !== "undefined") {
      const win = window as unknown as { ethereum?: Eip1193Provider };
      if (win.ethereum && typeof win.ethereum.request === "function") {
        return win.ethereum;
      }
    }
    return null;
  }, [connector]);

  const readLiveChainId = useCallback(async (): Promise<number | undefined> => {
    if (connector && typeof connector.getChainId === "function") {
      try {
        const cid = parseChainId(await connector.getChainId());
        if (cid !== undefined) return cid;
      } catch {
        // Try raw provider below
      }
    }
    const prov = await getProvider();
    if (prov) {
      try {
        const hex = await prov.request({ method: "eth_chainId" });
        const cid = parseChainId(hex);
        if (cid !== undefined) return cid;
      } catch {
        // Ignore provider read failures
      }
    }
    return parseChainId(accountChainId);
  }, [connector, getProvider, accountChainId]);

  useEffect(() => {
    if (!isConnected) {
      setProviderChainId(undefined);
      return;
    }

    let cancelled = false;
    let activeProvider: Eip1193Provider | null = null;

    const handleChainChanged = (nextHex: unknown) => {
      const nextId = parseChainId(nextHex);
      if (!cancelled && nextId !== undefined) {
        setProviderChainId(nextId);
      }
    };

    const sync = async () => {
      const liveId = await readLiveChainId();
      if (!cancelled && liveId !== undefined) {
        setProviderChainId(liveId);
      }
      const prov = await getProvider();
      if (!cancelled && prov?.on) {
        activeProvider = prov;
        prov.on("chainChanged", handleChainChanged);
      }
    };

    sync();

    return () => {
      cancelled = true;
      if (activeProvider?.removeListener) {
        activeProvider.removeListener("chainChanged", handleChainChanged);
      }
    };
  }, [isConnected, address, accountChainId, getProvider, readLiveChainId]);

  // Prefer live EIP-1193 chainId so unconfigured chains like Mainnet (1) are never masked
  const realChainId = isConnected ? (providerChainId ?? parseChainId(accountChainId)) : undefined;
  const wrongNetwork = isWrongNetwork(isConnected, realChainId, TARGET_CHAIN_ID);
  const chainLabel = isConnected
    ? formatChainLabel(realChainId, accountChain?.name)
    : "Not connected";

  const ensureBaseSepolia = useCallback(
    async (explicitProvider?: Eip1193Provider | null) => {
      const result = await switchOrAddTargetChain({
        currentChainId: realChainId,
        targetChainId: TARGET_CHAIN_ID,
        switchChain: async ({ chainId }) =>
          switchChainAsync({ chainId: chainId as 84532 | 31337 }),
        getProvider: async () => explicitProvider ?? (await getProvider()),
        readChainId: readLiveChainId
      });
      setProviderChainId(result);
      return result;
    },
    [realChainId, switchChainAsync, getProvider, readLiveChainId]
  );

  return {
    address,
    isConnected,
    connector,
    realChainId,
    chainLabel,
    wrongNetwork,
    isSwitchingChain,
    ensureBaseSepolia,
    getProvider,
    readLiveChainId
  };
}
