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
