// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

/*
 * REHEARSAL-ONLY — NOT THE CANONICAL ARBITRUM BRIDGE.
 *
 * Minimal stand-in deployed on a local Anvil "RTBNXH" chain purely to
 * prove the RTBNXH bridge tracker's event-decoding, lifecycle-state,
 * and reconciliation code against real EVM receipts. The real child
 * side of the bridge is Nitro itself (ArbRetryableTx / ArbSys
 * precompiles), created by the Orbit rollup deployment, which does
 * not exist yet. Nothing in this file may be deployed to a live
 * network or described as the canonical bridge.
 *
 * Model: the contract holds a pre-funded ETH float (a local stand-in
 * for the child chain's bridge-backed ETH supply). creditDeposit pays
 * a redeemed ticket's recipient out of that float, exactly once per
 * ticket. initiateWithdrawal burns the withdrawn ETH (sends it to the
 * dead address), modeling the child-side burn that precedes a parent
 * Outbox execution.
 */
contract RehearsalChildBridge {
    address public immutable relayer;
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;

    uint256 public nextWithdrawalId;
    mapping(uint256 => bool) public credited;

    event FloatFunded(address indexed from, uint256 amount);
    event DepositCredited(uint256 indexed ticketId, address indexed to, uint256 amount);
    event WithdrawalInitiated(uint256 indexed withdrawalId, address indexed from, address indexed to, uint256 amount);

    modifier onlyRelayer() {
        require(msg.sender == relayer, "rehearsal: not relayer");
        _;
    }

    constructor(address relayer_) {
        relayer = relayer_;
    }

    function fundFloat() external payable {
        emit FloatFunded(msg.sender, msg.value);
    }

    /// @notice Second call for the same ticket REVERTS — double-credit
    /// is impossible, mirroring one-time retryable redemption.
    function creditDeposit(uint256 ticketId, address to, uint256 amount) external onlyRelayer {
        require(!credited[ticketId], "rehearsal: ticket already credited");
        credited[ticketId] = true;
        require(address(this).balance >= amount, "rehearsal: float shortfall");
        (bool ok,) = to.call{value: amount}("");
        require(ok, "rehearsal: credit failed");
        emit DepositCredited(ticketId, to, amount);
    }

    function initiateWithdrawal(address l1To) external payable returns (uint256 withdrawalId) {
        require(msg.value > 0, "rehearsal: zero withdrawal");
        withdrawalId = ++nextWithdrawalId;
        (bool ok,) = BURN.call{value: msg.value}("");
        require(ok, "rehearsal: burn failed");
        emit WithdrawalInitiated(withdrawalId, msg.sender, l1To, msg.value);
    }

    receive() external payable {}
}
