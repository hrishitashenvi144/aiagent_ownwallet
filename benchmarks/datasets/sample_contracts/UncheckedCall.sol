// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract UncheckedCall {
    address private immutable owner;

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    receive() external payable {}

    function sendEther(
        address payable recipient,
        uint256 amount
    ) external onlyOwner {
        require(recipient != address(0), "Zero recipient");

        // Intentionally vulnerable:
        // The return value of the low-level call is ignored.
        recipient.call{value: amount}("");
    }
}