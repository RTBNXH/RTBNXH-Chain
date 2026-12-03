// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

// Phase 5 Mission 4 — INVARIANT suite for InscriptionMarket.
//
// A handler drives randomized deposit/list/buy/cancel/reclaim/withdraw
// sequences. Royalty recipients are drawn from the actor set itself so
// the set of addresses that can ever hold a pending credit is closed
// and enumerable. After every action Foundry checks:
//   * the market's ETH balance equals the sum of pendingWithdrawals over
//     every account that can hold a credit (actors + treasury);
//   * custody: an inscription the ghost ledger marks held/listed has
//     custodianOf == its depositor (and an active listing iff listed);
//     a delivered inscription has custodianOf == 0 and no active listing;
//   * total ETH across actors + treasury + market is conserved.

import {Test} from "forge-std/Test.sol";
import {InscriptionMarket} from "../src/InscriptionMarket.sol";

contract MarketHandler is Test {
    InscriptionMarket public market;
    address public treasury;
    address[4] public actors;

    bytes32[] public ids;
    mapping(bytes32 => uint8) public ghostState; // 1 held, 2 listed, 3 gone
    mapping(bytes32 => address) public ghostCustodian;
    mapping(bytes32 => uint256) public ghostListing;
    uint256 private _counter;

    constructor(InscriptionMarket market_, address treasury_, address[4] memory actors_) {
        market = market_;
        treasury = treasury_;
        actors = actors_;
    }

    function actorAt(uint256 i) external view returns (address) {
        return actors[i];
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    function idAt(uint256 i) external view returns (bytes32) {
        return ids[i];
    }

    function _pick(uint8 want, uint256 rnd) internal view returns (int256) {
        if (ids.length == 0) return -1;
        uint256 start = rnd % ids.length;
        for (uint256 k = 0; k < ids.length; k++) {
            uint256 idx = (start + k) % ids.length;
            if (ghostState[ids[idx]] == want) return int256(idx);
        }
        return -1;
    }

    function deposit(uint256 sellerSeed) external {
        if (ids.length >= 24) return;
        bytes32 id = keccak256(abi.encodePacked("inv-inscription", _counter++));
        address s = actors[bound(sellerSeed, 0, actors.length - 1)];
        vm.prank(s);
        (bool ok,) = address(market).call(abi.encodePacked(id));
        if (!ok) return;
        ids.push(id);
        ghostState[id] = 1;
        ghostCustodian[id] = s;
    }

    function list(uint256 rnd) external {
        int256 idx = _pick(1, rnd);
        if (idx < 0) return;
        bytes32 id = ids[uint256(idx)];
        uint256 price = bound(rnd >> 16, 1, 5 ether);
        uint16 bps = uint16(bound(rnd >> 32, 0, 2500));
        address rr = bps == 0 ? address(0) : actors[bound(rnd >> 48, 0, actors.length - 1)];
        vm.prank(ghostCustodian[id]);
        try market.list(id, price, bytes32(0), bps, rr) returns (uint256 listingId) {
            ghostState[id] = 2;
            ghostListing[id] = listingId;
        } catch {}
    }

    function buy(uint256 rnd) external {
        int256 idx = _pick(2, rnd);
        if (idx < 0) return;
        bytes32 id = ids[uint256(idx)];
        (,, uint256 price,,,, bool active) = market.listings(ghostListing[id]);
        if (!active) return;
        address b = actors[bound(rnd >> 8, 0, actors.length - 1)];
        if (b.balance < price) return;
        vm.prank(b);
        try market.buy{value: price}(ghostListing[id]) {
            ghostState[id] = 3;
            ghostCustodian[id] = address(0);
        } catch {}
    }

    function cancel(uint256 rnd) external {
        int256 idx = _pick(2, rnd);
        if (idx < 0) return;
        bytes32 id = ids[uint256(idx)];
        vm.prank(ghostCustodian[id]);
        try market.cancel(ghostListing[id]) {
            ghostState[id] = 3;
            ghostCustodian[id] = address(0);
        } catch {}
    }

    function reclaim(uint256 rnd) external {
        int256 idx = _pick(1, rnd);
        if (idx < 0) return;
        bytes32 id = ids[uint256(idx)];
        vm.prank(ghostCustodian[id]);
        try market.reclaim(id) {
            ghostState[id] = 3;
            ghostCustodian[id] = address(0);
        } catch {}
    }

    function withdraw(uint256 actorSeed) external {
        address a = actors[bound(actorSeed, 0, actors.length - 1)];
        if (market.pendingWithdrawals(a) == 0) return;
        vm.prank(a);
        try market.withdraw() {} catch {}
    }

    function withdrawTreasury() external {
        if (market.pendingWithdrawals(treasury) == 0) return;
        vm.prank(treasury);
        try market.withdraw() {} catch {}
    }
}

contract MarketInvariantTest is Test {
    InscriptionMarket internal market;
    address internal treasury = makeAddr("invTreasury");
    address[4] internal actors;
    MarketHandler internal handler;
    uint256 internal totalDealt;

    function setUp() public {
        market = new InscriptionMarket(treasury);
        for (uint256 i = 0; i < actors.length; i++) {
            actors[i] = makeAddr(string(abi.encodePacked("mktActor", vm.toString(i))));
            vm.deal(actors[i], 100 ether);
            totalDealt += 100 ether;
        }
        handler = new MarketHandler(market, treasury, actors);
        targetContract(address(handler));
    }

    function invariant_MarketBalanceEqualsPendingSum() public view {
        uint256 sum = market.pendingWithdrawals(treasury);
        for (uint256 i = 0; i < actors.length; i++) {
            sum += market.pendingWithdrawals(actors[i]);
        }
        assertEq(address(market).balance, sum);
    }

    function invariant_CustodyMatchesGhostLedger() public view {
        uint256 n = handler.idsLength();
        for (uint256 i = 0; i < n; i++) {
            bytes32 id = handler.idAt(i);
            uint8 st = handler.ghostState(id);
            if (st == 3) {
                assertEq(market.custodianOf(id), address(0));
                assertEq(market.activeListingOf(id), 0);
            } else {
                assertEq(market.custodianOf(id), handler.ghostCustodian(id));
                if (st == 2) {
                    uint256 lid = handler.ghostListing(id);
                    assertEq(market.activeListingOf(id), lid);
                    (,,,,,, bool active) = market.listings(lid);
                    assertTrue(active);
                } else {
                    assertEq(market.activeListingOf(id), 0);
                }
            }
        }
    }

    function invariant_EthConserved() public view {
        uint256 total = address(market).balance + treasury.balance;
        for (uint256 i = 0; i < actors.length; i++) {
            total += actors[i].balance;
        }
        assertEq(total, totalDealt);
    }
}
