import { http, createConfig } from "wagmi";
import { baseSepolia, foundry } from "wagmi/chains";
import { injected } from "wagmi/connectors";
import { BASE_SEPOLIA_DEPLOYMENT } from "./deployments";

export const TARGET_CHAIN_ID: 84532 | 31337 =
  BASE_SEPOLIA_DEPLOYMENT.chainId === foundry.id ? foundry.id : baseSepolia.id;
export const DEFAULT_USDC_ADDRESS = BASE_SEPOLIA_DEPLOYMENT.usdcAddress;
export const DEFAULT_AGENT_WALLET_ADDRESS = BASE_SEPOLIA_DEPLOYMENT.agentWalletAddress;

const BASE_SEPOLIA_RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL || BASE_SEPOLIA_DEPLOYMENT.rpcUrl || "https://sepolia.base.org";

export const wagmiConfig = createConfig({
  chains: [baseSepolia, foundry],
  connectors: [injected()],
  transports: {
    [baseSepolia.id]: http(BASE_SEPOLIA_RPC_URL),
    [foundry.id]: http("http://127.0.0.1:8545")
  },
  ssr: true
});

export const MOCK_USDC_ABI = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" }
    ],
    outputs: [{ name: "", type: "bool" }]
  },
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" }
    ],
    outputs: []
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }]
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }]
  }
] as const;

export const ERC20_TRANSFER_ABI = MOCK_USDC_ABI;

export const AGENT_WALLET_ABI = [
  {
    type: "function",
    name: "owner",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }]
  },
  {
    type: "function",
    name: "paused",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "bool" }]
  },
  {
    type: "function",
    name: "pause",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: []
  },
  {
    type: "function",
    name: "unpause",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: []
  }
] as const;
