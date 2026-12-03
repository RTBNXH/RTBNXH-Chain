// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {InscriptionMarket} from "../InscriptionMarket.sol";

/// @notice Test-only attacker. Poses as a payee of the InscriptionMarket
/// (typically the royalty recipient). When the market sends it ETH during
/// `withdraw`, its receive() tries to re-enter the market — a second
/// `withdraw`, and a `buy` of another listing — and records whether either
/// re-entrant call succeeded. A correct market makes both fail, and the
/// attacker ends up with exactly the amount it was credited, once.
contract MaliciousPayee {
    InscriptionMarket public immutable market;
    uint256 public targetListingId;
    bool public reentryWithdrawSucceeded;
    bool public reentryBuySucceeded;
    uint256 public totalReceived;

    constructor(InscriptionMarket market_) {
        market = market_;
    }

    function setTargetListing(uint256 listingId) external {
        targetListingId = listingId;
    }

    /// @notice Starts the (legitimate, outer) withdrawal that triggers the attack.
    function attackWithdraw() external {
        market.withdraw();
    }

    receive() external payable {
        totalReceived += msg.value;
        // Re-entry attempt 1: withdraw again — the balance was already
        // zeroed and the guard is held, so this must fail.
        try market.withdraw() {
            reentryWithdrawSucceeded = true;
        } catch {}
        // Re-entry attempt 2: buy another listing with the ETH just
        // received — the market's guard covers buy() too, so this must fail.
        if (targetListingId != 0 && address(this).balance >= 1 ether) {
            try market.buy{value: 1 ether}(targetListingId) {
                reentryBuySucceeded = true;
            } catch {}
        }
    }
}
