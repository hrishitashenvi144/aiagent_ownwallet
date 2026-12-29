from analysis.fuzz_synthesizer import synthesize_poc

SAMPLE_SOURCE = """
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract SimpleReentrancy {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 bal = balances[msg.sender];
        require(bal > 0, "Zero balance");
        (bool success, ) = msg.sender.call{value: bal}("");
        require(success, "Failed");
        balances[msg.sender] = 0;
    }
}
"""


def test_generates_supported_reentrancy_poc(tmp_path):
    finding = {
        "id": "SLITHER-REENTRANCY-ETH-001",
        "title": "Reentrancy Eth",
        "severity": "High",
    }

    result = synthesize_poc(SAMPLE_SOURCE, finding, tmp_path / "foundry")

    assert result["generated"] is True
    assert result["live_llm_used"] is False
    assert (tmp_path / "foundry" / "foundry.toml").exists()
    assert (
        tmp_path / "foundry" / "src" / "SimpleReentrancy.sol"
    ).exists()
    test_file = tmp_path / "foundry" / "test" / "PoCReentrancy.t.sol"
    assert test_file.exists()
    assert "testFuzz_ReentrancyDrainsMoreThanDeposited" in (
        test_file.read_text(encoding="utf-8")
    )


def test_rejects_low_severity_finding(tmp_path):
    result = synthesize_poc(
        SAMPLE_SOURCE,
        {"id": "SWC-107", "title": "Reentrancy", "severity": "Low"},
        tmp_path / "foundry",
    )

    assert result["generated"] is False


def test_rejects_unsupported_finding(tmp_path):
    result = synthesize_poc(
        SAMPLE_SOURCE,
        {"id": "SWC-104", "title": "Unchecked call", "severity": "High"},
        tmp_path / "foundry",
    )

    assert result["generated"] is False


def test_rejects_unmatched_source(tmp_path):
    result = synthesize_poc(
        "contract Other { function f() external {} }",
        {"id": "SWC-107", "title": "Reentrancy", "severity": "High"},
        tmp_path / "foundry",
    )

    assert result["generated"] is False


TREASURY_VAULT_SOURCE = """// SPDX-License-Identifier: MIT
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
}
"""

SAFE_VAULT_SOURCE = """// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract SafeVault {
    mapping(address => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0, "Empty balance");
        balances[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "Transfer failed");
    }
}
"""


def test_generates_treasury_vault_reentrancy_poc(tmp_path):
    finding = {
        "id": "SLITHER-REENTRANCY-ETH-002",
        "title": "Reentrancy in TreasuryVault.withdraw()",
        "severity": "Critical",
    }
    result = synthesize_poc(TREASURY_VAULT_SOURCE, finding, tmp_path / "treasury")
    assert result["generated"] is True
    assert result["contract_name"] == "TreasuryVault"
    assert (tmp_path / "treasury" / "src" / "TreasuryVault.sol").exists()
    test_txt = (tmp_path / "treasury" / "test" / "PoCReentrancy.t.sol").read_text(encoding="utf-8")
    assert "import \"../src/TreasuryVault.sol\";" in test_txt
    assert "TreasuryVault public immutable target;" in test_txt


def test_rejects_safe_vault_and_cei_compliant_vault(tmp_path):
    finding = {"id": "SWC-107", "title": "Reentrancy", "severity": "High"}
    assert synthesize_poc(SAFE_VAULT_SOURCE, finding, tmp_path / "safe1")["generated"] is False

    cei_compliant_treasury = SAFE_VAULT_SOURCE.replace("contract SafeVault", "contract TreasuryVault")
    assert synthesize_poc(cei_compliant_treasury, finding, tmp_path / "safe2")["generated"] is False

