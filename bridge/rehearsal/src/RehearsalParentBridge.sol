// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

/*
 * REHEARSAL-ONLY — NOT THE CANONICAL ARBITRUM BRIDGE.
 *
 * This contract is a minimal stand-in deployed on a local Anvil
 * "parent chain" purely to prove the RTBNXH bridge tracker's
 * event-decoding, lifecycle-state, and reconciliation code against
 * real EVM receipts. The canonical bridge (Inbox / Bridge / Outbox /
 * gateways) is created by the Orbit rollup deployment and does not
 * exist yet; its addresses must come from that deployment
 * (see ../bridge-config.template.json). Nothing in this file may be
 * deployed to a live network or described as the canonical bridge.
 *
 * Model: depositETH locks ETH in escrow and opens a ticket (models
 * Inbox.createRetryableTicket). The off-chain rehearsal driver plays
 * the relayer: markRedeemed mirrors the ticket's redemption executing
 * on the child chain (escrowed ETH stays locked on the parent, exactly
 * as in the real bridge, where it backs the child-side ETH). An
 * unredeemed ticket can be expired after its lifetime for a refund.
 * Withdrawals are registered with a challenge window (models the
 * Outbox flow) and can be executed only after it elapses.
 */
contract RehearsalParentBridge {
    address public immutable relayer;
    uint256 public immutable ticketLifetimeSeconds;

    uint256 public nextTicketId;

    struct Ticket {
        address from;
        address to;
        uint256 amount;
        uint256 createdAt;
        uint8 state; // 0 none, 1 created, 2 redeemed, 3 expired
    }

    struct Withdrawal {
        address to;
        uint256 amount;
        uint256 challengeEndsAt;
        bool registered;
        bool executed;
    }

    mapping(uint256 => Ticket) public tickets;
    mapping(uint256 => Withdrawal) public withdrawals;
    mapping(address => uint256) public pendingRefunds;

    event DepositInitiated(uint256 indexed ticketId, address indexed from, address indexed to, uint256 amount);
    event TicketRedeemed(uint256 indexed ticketId);
    event TicketExpired(uint256 indexed ticketId, uint256 refundAmount);
    event WithdrawalRegistered(
        uint256 indexed withdrawalId, address indexed from, address indexed to, uint256 amount, uint256 challengeEndsAt
    );
    event WithdrawalFinalized(uint256 indexed withdrawalId, address indexed to, uint256 amount);

    modifier onlyRelayer() {
        require(msg.sender == relayer, "rehearsal: not relayer");
        _;
    }

    constructor(address relayer_, uint256 ticketLifetimeSeconds_) {
        relayer = relayer_;
        ticketLifetimeSeconds = ticketLifetimeSeconds_;
    }

    function depositETH(address to) external payable returns (uint256 ticketId) {
        require(msg.value > 0, "rehearsal: zero deposit");
        ticketId = ++nextTicketId;
        tickets[ticketId] = Ticket({from: msg.sender, to: to, amount: msg.value, createdAt: block.timestamp, state: 1});
        emit DepositInitiated(ticketId, msg.sender, to, msg.value);
    }

    /// @notice Second call for the same ticket REVERTS — this is the
    /// double-redeem rejection the tracker rehearsal exercises.
    function markRedeemed(uint256 ticketId) external onlyRelayer {
        Ticket storage t = tickets[ticketId];
        require(t.state == 1, "rehearsal: ticket not open");
        t.state = 2;
        emit TicketRedeemed(ticketId);
    }

    function expireTicket(uint256 ticketId) external {
        Ticket storage t = tickets[ticketId];
        require(t.state == 1, "rehearsal: ticket not open");
        require(block.timestamp > t.createdAt + ticketLifetimeSeconds, "rehearsal: ticket still live");
        t.state = 3;
        pendingRefunds[t.from] += t.amount;
        emit TicketExpired(ticketId, t.amount);
    }

    function withdrawRefund() external {
        uint256 amt = pendingRefunds[msg.sender];
        require(amt > 0, "rehearsal: no refund");
        pendingRefunds[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amt}("");
        require(ok, "rehearsal: refund failed");
    }

    function registerWithdrawal(
        uint256 withdrawalId,
        address from,
        address to,
        uint256 amount,
        uint256 challengePeriodSeconds
    ) external onlyRelayer {
        Withdrawal storage w = withdrawals[withdrawalId];
        require(!w.registered, "rehearsal: already registered");
        uint256 ends = block.timestamp + challengePeriodSeconds;
        withdrawals[withdrawalId] =
            Withdrawal({to: to, amount: amount, challengeEndsAt: ends, registered: true, executed: false});
        emit WithdrawalRegistered(withdrawalId, from, to, amount, ends);
    }

    function executeWithdrawal(uint256 withdrawalId) external {
        Withdrawal storage w = withdrawals[withdrawalId];
        require(w.registered, "rehearsal: unknown withdrawal");
        require(!w.executed, "rehearsal: already executed");
        require(block.timestamp >= w.challengeEndsAt, "rehearsal: challenge period running");
        require(address(this).balance >= w.amount, "rehearsal: escrow shortfall");
        w.executed = true;
        (bool ok,) = w.to.call{value: w.amount}("");
        require(ok, "rehearsal: payout failed");
        emit WithdrawalFinalized(withdrawalId, w.to, w.amount);
    }

    receive() external payable {}
}
