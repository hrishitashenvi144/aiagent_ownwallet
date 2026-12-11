import { Report } from "./types";

export const TREASURY_VAULT_SAMPLE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TreasuryVault {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0, "Empty balance");

        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "Transfer failed");

        balances[msg.sender] = 0;
    }
}`;

export const SAMPLE_REPORT: Report = {
  job_id: "sample",
  timestamp: new Date(Date.now() - 12 * 60_000).toISOString(),
  scan_depth: "deep",
  target_contract: "TreasuryVault",
  summary: {
    risk_score: 69.0,
    total_critical: 1,
    total_high: 1,
    total_medium: 0,
    total_low: 1,
    total_informational: 0,
    total_verified: 1
  },
  findings: [
    {
      id: "SWC-107-001",
      title: "Reentrancy in withdraw()",
      severity: "Critical",
      confidence: "High",
      location: {
        file: "TreasuryVault.sol",
        contract_name: "TreasuryVault",
        function_name: "withdraw()",
        start_line: 11,
        end_line: 19
      },
      evidence: `(bool ok, ) = msg.sender.call{value: amount}("");\nbalances[msg.sender] = 0;`,
      explanation:
        "ETH is sent to msg.sender before resetting their recorded balance. A malicious contract can re-enter withdraw() in its receive() hook and drain the vault.",
      suggested_fix:
        "Set balances[msg.sender] = 0 before making the external call, and add OpenZeppelin ReentrancyGuard.",
      tool_source: "slither",
      verified: true,
      poc_path: "test/PoCReentrancy.t.sol"
    },
    {
      id: "ACC-002",
      title: "Missing slippage floor on swap execution",
      severity: "High",
      confidence: "Low",
      location: {
        file: "TreasuryVault.sol",
        contract_name: "TreasuryVault",
        function_name: "rebalance(uint256)",
        start_line: 34,
        end_line: 42
      },
      evidence: "router.swapExactTokens(amountIn, 0, path, address(this), deadline);",
      explanation:
        "Passing 0 as minimum output exposes rebalancing calls to sandwich extraction when pool liquidity is shallow.",
      suggested_fix: "Require a non-zero minAmountOut checked against an on-chain price feed.",
      tool_source: "aderyn",
      verified: false
    },
    {
      id: "SWC-104-003",
      title: "Unchecked return value on ERC-20 transfer",
      severity: "Low",
      confidence: "Medium",
      location: {
        file: "TreasuryVault.sol",
        contract_name: "TreasuryVault",
        function_name: "sweepFee()",
        start_line: 51,
        end_line: 55
      },
      evidence: "token.transfer(treasury, fee);",
      explanation:
        "Some ERC-20 tokens return false instead of reverting when a transfer fails.",
      suggested_fix: "Use OpenZeppelin SafeERC20.safeTransfer().",
      tool_source: "slither",
      verified: false
    }
  ],
  triage_notes:
    "Detected 1 exploit-verified Critical reentrancy issue, 1 unverified High finding, and 1 Low informational transfer check.",
  agent_execution_summary: {
    total_steps: 4,
    total_tokens: 4820,
    total_cost_usd: 5.012,
    tools_executed: ["stub_analysis", "exploit_poc_runner", "subagent_escrow_hire"],
    trace_available: true
  }
};
