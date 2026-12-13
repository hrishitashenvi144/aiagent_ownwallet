export type WalletErrorKind =
  | "wrong_network"
  | "rejected"
  | "insufficient_funds"
  | "no_wallet"
  | "unknown";

export interface FormattedWalletError {
  kind: WalletErrorKind;
  message: string;
}

function extractMessage(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    const rec = err as { shortMessage?: unknown; message?: unknown; cause?: unknown };
    const parts = [
      typeof rec.shortMessage === "string" ? rec.shortMessage : "",
      typeof rec.message === "string" ? rec.message : "",
      rec.cause ? extractMessage(rec.cause) : ""
    ].filter(Boolean);
    return parts.join(" ");
  }
  return String(err);
}

export function formatWalletError(err: unknown): FormattedWalletError {
  const raw = extractMessage(err);
  const lower = raw.toLowerCase();

  if (
    lower.includes("user rejected") ||
    lower.includes("user denied") ||
    lower.includes("rejected the request") ||
    lower.includes("4001")
  ) {
    return {
      kind: "rejected",
      message: "Transaction cancelled in wallet. Nothing was submitted."
    };
  }

  if (
    lower.includes("chain") &&
    (lower.includes("mismatch") || lower.includes("switch") || lower.includes("unsupported"))
  ) {
    return {
      kind: "wrong_network",
      message: "Wrong network detected. Please switch MetaMask to Base Sepolia (84532)."
    };
  }

  if (
    lower.includes("insufficient funds") ||
    lower.includes("exceeds balance") ||
    lower.includes("transfer amount exceeds") ||
    lower.includes("erc20insufficientbalance")
  ) {
    return {
      kind: "insufficient_funds",
      message:
        "Insufficient balance. Use 'Get test USDC' to mint testnet mUSDC, and ensure your wallet has Base Sepolia ETH for gas."
    };
  }

  if (lower.includes("connector not found") || lower.includes("provider not found")) {
    return {
      kind: "no_wallet",
      message: "No browser wallet detected. Install MetaMask to interact on Base Sepolia."
    };
  }

  const firstLine = raw.split("\n")[0]?.trim();
  return {
    kind: "unknown",
    message: firstLine || "Wallet transaction failed. Check MetaMask and try again."
  };
}
