import { http, createConfig } from "wagmi";
import { baseSepolia, foundry } from "wagmi/chains";
import { injected } from "wagmi/connectors";

export const DEFAULT_USDC_ADDRESS =
  (process.env.NEXT_PUBLIC_USDC_ADDRESS as `0x${string}` | undefined) ||
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

const BASE_SEPOLIA_RPC_URL = process.env.NEXT_PUBLIC_RPC_URL;

export const wagmiConfig = createConfig({
  chains: [baseSepolia, foundry],
  connectors: [injected()],
  transports: {
    [baseSepolia.id]: BASE_SEPOLIA_RPC_URL ? http(BASE_SEPOLIA_RPC_URL) : http(),
    [foundry.id]: http("http://127.0.0.1:8545")
  },
  ssr: true
});

export const ERC20_TRANSFER_ABI = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" }
    ],
    outputs: [{ name: "", type: "bool" }]
  }
] as const;
