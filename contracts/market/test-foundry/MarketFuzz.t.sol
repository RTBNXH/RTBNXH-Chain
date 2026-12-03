// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

// Phase 5 Mission 4 — FUZZ suite for InscriptionMarket.
//
//   * Settlement math (spec §8.2) over random prices and royalty rates:
//     royalty = floor(P * bps / 10000) with bps capped at 2500,
//     fee = floor(P * 200 / 10000), seller gets the remainder, and the
//     three credits always sum to the price exactly.
//   * The 2500 bps royalty cap rejects above-cap listings.
//   * A randomized deposit/list/buy/cancel/reclaim/withdraw sequence
//     conserves both custody (the market holds exactly the inscriptions
//     the ghost ledger says it holds) and ETH (every wei dealt into the
//     system is in an actor wallet or the market, and the market's
//     balance equals total pending withdrawals at the end).
//   * The Hardhat reentrancy attack (market.test.js) ported to Foundry:
//     a MaliciousPayee royalty recipient cannot double-withdraw or
//     re-enter buy(), and is paid exactly its credit, once. Plus a
//     fuzzed-price variant of the same attack.

import {Test} from "forge-std/Test.sol";
import {InscriptionMarket} from "../src/InscriptionMarket.sol";
import {MaliciousPayee} from "../src/mocks/MaliciousPayee.sol";

contract MarketFuzzTest is Test {
    InscriptionMarket internal market;
    address internal treasury = makeAddr("treasury");
    address internal seller = makeAddr("seller");
    address internal buyer = makeAddr("buyer");
    address internal royaltyRecipient = makeAddr("royaltyRecipient");

    function setUp() public {
        market = new InscriptionMarket(treasury);
    }

    function _id(uint256 seed) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("inscription", seed));
    }

    function _deposit(address from, bytes32 id) internal {
        vm.prank(from);
        (bool ok,) = address(market).call(abi.encodePacked(id));
        require(ok, "deposit call failed");
        require(market.custodianOf(id) == from, "custody not recorded");
    }

    // ---- settlement math ----

    function testFuzz_SettlementMathExact(uint256 priceSeed, uint256 bpsSeed, uint256 idSeed)
        public
    {
        uint256 price = bound(priceSeed, 1, 10_000 ether);
        uint16 bps = uint16(bound(bpsSeed, 0, 2500));
        bytes32 id = _id(idSeed);

        _deposit(seller, id);
        vm.prank(seller);
        uint256 listingId = market.list(id, price, bytes32(0), bps, royaltyRecipient);

        vm.deal(buyer, price);
        vm.prank(buyer);
        market.buy{value: price}(listingId);

        uint256 royalty = (price * bps) / 10_000;
        uint256 fee = (price * 200) / 10_000;
        uint256 sellerAmt = price - royalty - fee;

        assertEq(market.pendingWithdrawals(royaltyRecipient), royalty);
        assertEq(market.pendingWithdrawals(treasury), fee);
        assertEq(market.pendingWithdrawals(seller), sellerAmt);
        // The three credits sum to the price to the wei — nothing created,
        // nothing lost to rounding.
        assertEq(royalty + fee + sellerAmt, price);
        assertEq(address(market).balance, price);
        // Custody released to the buyer (contract-side ledger cleared).
        assertEq(market.custodianOf(id), address(0));
        assertEq(market.activeListingOf(id), 0);
    }

    function testFuzz_RoyaltyAboveCapReverts(uint256 bpsSeed, uint256 idSeed) public {
        uint16 bps = uint16(bound(bpsSeed, 2501, type(uint16).max));
        bytes32 id = _id(idSeed);
        _deposit(seller, id);
        vm.prank(seller);
        vm.expectRevert("RTBNXH Market: royalty exceeds 2500 bps cap");
        market.list(id, 1 ether, bytes32(0), bps, royaltyRecipient);
    }

    function testFuzz_BuyWithWrongPaymentReverts(uint256 priceSeed, uint256 deltaSeed) public {
        uint256 price = bound(priceSeed, 2, 10_000 ether);
        bytes32 id = _id(priceSeed);
        _deposit(seller, id);
        vm.prank(seller);
        uint256 listingId = market.list(id, price, bytes32(0), 0, address(0));

        uint256 wrong = price + bound(deltaSeed, 1, 1 ether); // overpay also reverts
        vm.deal(buyer, wrong);
        vm.prank(buyer);
        vm.expectRevert("RTBNXH Market: must pay the exact price");
        market.buy{value: wrong}(listingId);
    }

    // ---- randomized operation sequence: custody + ETH conservation ----
    // Ghost ledger kept in storage (not stack locals): viaIR compilation
    // of a 40-entry memory-array version of this test overflows the stack.

    uint8 internal constant ST_NONE = 0;
    uint8 internal constant ST_HELD = 1; // deposited, unlisted
    uint8 internal constant ST_LISTED = 2;
    uint8 internal constant ST_GONE = 3; // sold / cancelled / reclaimed

    address[3] internal seqSellers;
    address[2] internal seqBuyers;
    bytes32[] internal seqIds;
    uint8[] internal seqState;
    address[] internal seqCustodian;
    uint256[] internal seqListing;

    function _seqDeposit(uint256 seed, uint256 rnd) internal {
        if (seqIds.length >= 40) return;
        bytes32 id = _id(uint256(keccak256(abi.encode(seed, "dep", seqIds.length))));
        address s = seqSellers[(rnd >> 8) % seqSellers.length];
        _deposit(s, id);
        seqIds.push(id);
        seqState.push(ST_HELD);
        seqCustodian.push(s);
        seqListing.push(0);
    }

    function _seqList(uint256 rnd) internal {
        uint256 idx = _pickWithState(seqState, ST_HELD, rnd);
        if (idx == type(uint256).max) return;
        uint256 price = bound(rnd >> 16, 1, 5 ether);
        uint16 bps = uint16(bound(rnd >> 32, 0, 2500));
        address rr = bps == 0 ? address(0) : royaltyRecipient;
        vm.prank(seqCustodian[idx]);
        seqListing[idx] = market.list(seqIds[idx], price, bytes32(0), bps, rr);
        seqState[idx] = ST_LISTED;
    }

    function _seqBuy(uint256 rnd) internal {
        uint256 idx = _pickWithState(seqState, ST_LISTED, rnd);
        if (idx == type(uint256).max) return;
        (,, uint256 price,,,,) = _listing(seqListing[idx]);
        address b = seqBuyers[(rnd >> 8) % seqBuyers.length];
        if (b.balance < price) return;
        vm.prank(b);
        market.buy{value: price}(seqListing[idx]);
        seqState[idx] = ST_GONE;
        seqCustodian[idx] = address(0);
    }

    function _seqCancel(uint256 rnd) internal {
        uint256 idx = _pickWithState(seqState, ST_LISTED, rnd);
        if (idx == type(uint256).max) return;
        vm.prank(seqCustodian[idx]);
        market.cancel(seqListing[idx]);
        seqState[idx] = ST_GONE;
        seqCustodian[idx] = address(0);
    }

    function _seqReclaim(uint256 rnd) internal {
        uint256 idx = _pickWithState(seqState, ST_HELD, rnd);
        if (idx == type(uint256).max) return;
        vm.prank(seqCustodian[idx]);
        market.reclaim(seqIds[idx]);
        seqState[idx] = ST_GONE;
        seqCustodian[idx] = address(0);
    }

    function _seqWithdraw(uint256 rnd) internal {
        address[7] memory everyone = [
            seqSellers[0],
            seqSellers[1],
            seqSellers[2],
            seqBuyers[0],
            seqBuyers[1],
            royaltyRecipient,
            treasury
        ];
        address a = everyone[(rnd >> 8) % everyone.length];
        if (market.pendingWithdrawals(a) > 0) {
            vm.prank(a);
            market.withdraw();
        }
    }

    function testFuzz_OperationSequenceConservesCustodyAndEth(uint256 seed) public {
        seqSellers = [makeAddr("seqSeller0"), makeAddr("seqSeller1"), makeAddr("seqSeller2")];
        seqBuyers = [makeAddr("seqBuyer0"), makeAddr("seqBuyer1")];

        uint256 dealtEach = 100 ether;
        for (uint256 i = 0; i < 3; i++) vm.deal(seqSellers[i], dealtEach);
        for (uint256 i = 0; i < 2; i++) vm.deal(seqBuyers[i], dealtEach);

        for (uint256 step = 0; step < 30; step++) {
            uint256 rnd = uint256(keccak256(abi.encode(seed, step)));
            uint256 op = rnd % 6;
            if (op == 0) _seqDeposit(seed, rnd);
            else if (op == 1) _seqList(rnd);
            else if (op == 2) _seqBuy(rnd);
            else if (op == 3) _seqCancel(rnd);
            else if (op == 4) _seqReclaim(rnd);
            else _seqWithdraw(rnd);
        }

        // Custody: the contract's ledger matches the ghost ledger exactly.
        for (uint256 i = 0; i < seqIds.length; i++) {
            if (seqState[i] == ST_GONE) {
                assertEq(market.custodianOf(seqIds[i]), address(0));
                assertEq(market.activeListingOf(seqIds[i]), 0);
            } else {
                assertEq(market.custodianOf(seqIds[i]), seqCustodian[i]);
                if (seqState[i] == ST_LISTED) {
                    assertEq(market.activeListingOf(seqIds[i]), seqListing[i]);
                } else {
                    assertEq(market.activeListingOf(seqIds[i]), 0);
                }
            }
        }

        // ETH: the market holds exactly the sum of outstanding credits…
        uint256 pendingSum = market.pendingWithdrawals(royaltyRecipient)
            + market.pendingWithdrawals(treasury);
        for (uint256 i = 0; i < 3; i++) pendingSum += market.pendingWithdrawals(seqSellers[i]);
        for (uint256 i = 0; i < 2; i++) pendingSum += market.pendingWithdrawals(seqBuyers[i]);
        assertEq(address(market).balance, pendingSum);

        // …and no wei was created or destroyed anywhere in the system.
        uint256 total = address(market).balance + royaltyRecipient.balance + treasury.balance;
        for (uint256 i = 0; i < 3; i++) total += seqSellers[i].balance;
        for (uint256 i = 0; i < 2; i++) total += seqBuyers[i].balance;
        assertEq(total, dealtEach * 5);
    }

    function _pickWithState(uint8[] storage state, uint8 want, uint256 rnd)
        internal
        view
        returns (uint256)
    {
        uint256 count = state.length;
        if (count == 0) return type(uint256).max;
        uint256 start = rnd % count;
        for (uint256 k = 0; k < count; k++) {
            uint256 idx = (start + k) % count;
            if (state[idx] == want) return idx;
        }
        return type(uint256).max;
    }

    function _listing(uint256 listingId)
        internal
        view
        returns (
            address seller_,
            bytes32 inscriptionId,
            uint256 price,
            bytes32 collectionId,
            uint16 royaltyBps,
            address royaltyRecipient_,
            bool active
        )
    {
        return market.listings(listingId);
    }

    // ---- reentrancy (port of the Hardhat attack test) ----

    function test_Reentrancy_MaliciousPayeeCannotDoubleWithdrawOrReenterBuy() public {
        MaliciousPayee malicious = new MaliciousPayee(market);

        // Sale 1: malicious contract is royalty recipient at 1000 bps on a
        // 10 ETH sale -> exactly 1 ETH credit.
        bytes32 id1 = _id(1);
        _deposit(seller, id1);
        vm.prank(seller);
        uint256 listing1 = market.list(id1, 10 ether, bytes32(0), 1000, address(malicious));
        vm.deal(buyer, 10 ether);
        vm.prank(buyer);
        market.buy{value: 10 ether}(listing1);
        assertEq(market.pendingWithdrawals(address(malicious)), 1 ether);

        // Sale 2: unrelated 1 ETH listing for the re-entry attempt.
        bytes32 id2 = _id(2);
        _deposit(seller, id2);
        vm.prank(seller);
        uint256 listing2 = market.list(id2, 1 ether, bytes32(0), 0, address(0));
        malicious.setTargetListing(listing2);

        malicious.attackWithdraw();

        assertFalse(malicious.reentryWithdrawSucceeded());
        assertFalse(malicious.reentryBuySucceeded());
        assertEq(malicious.totalReceived(), 1 ether);
        assertEq(address(malicious).balance, 1 ether);
        assertEq(market.pendingWithdrawals(address(malicious)), 0);
        (,,,,,, bool active2) = _listing(listing2);
        assertTrue(active2); // target listing untouched
    }

    function testFuzz_Reentrancy_MaliciousPayeeFuzzedPrice(uint256 priceSeed) public {
        uint256 price = bound(priceSeed, 1 ether, 100 ether);
        MaliciousPayee malicious = new MaliciousPayee(market);

        // 2500 bps (the cap) maximizes the attacker's credit share.
        bytes32 id1 = _id(priceSeed);
        _deposit(seller, id1);
        vm.prank(seller);
        uint256 listing1 = market.list(id1, price, bytes32(0), 2500, address(malicious));
        vm.deal(buyer, price);
        vm.prank(buyer);
        market.buy{value: price}(listing1);

        uint256 credit = (price * 2500) / 10_000;
        assertEq(market.pendingWithdrawals(address(malicious)), credit);

        malicious.attackWithdraw();

        assertFalse(malicious.reentryWithdrawSucceeded());
        assertFalse(malicious.reentryBuySucceeded());
        // Paid exactly its credit, exactly once — no more, no less.
        assertEq(malicious.totalReceived(), credit);
        assertEq(address(malicious).balance, credit);
        assertEq(market.pendingWithdrawals(address(malicious)), 0);
    }
}
