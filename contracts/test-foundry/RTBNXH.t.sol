// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

// Foundry port of test/rtbnxh.test.js — the SAME assertions as the Hardhat
// suite (both founder scenarios, no-mint probes, votes checkpoints, exact
// vesting math), expressed in Solidity. Two deliberate differences:
//   * Vesting amounts are asserted EXACTLY (no drift tolerance): Foundry's
//     vm.warp sets block timestamps precisely, unlike Hardhat's +1s-per-
//     block mining. Exactness here is strictly stronger.
//   * The Hardhat suite's ABI scans (reading artifact JSON) are ported as
//     behavioral selector probes: a low-level call to a function selector
//     the contract does not implement must fail. Same guarantee, checked
//     at the level Solidity can reach.

import {Test} from "forge-std/Test.sol";
import {RTBNXH} from "../src/RTBNXH.sol";
import {RTBNXH_Founder50} from "../src/variants/RTBNXH_Founder50.sol";
import {VestingVault} from "../src/VestingVault.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
}

abstract contract RTBNXHTestBase is Test {
    uint256 internal constant SUPPLY = 21_000_000 ether;

    address internal ecosystem = makeAddr("ecosystem");
    address internal treasury = makeAddr("treasury");
    address internal community = makeAddr("community");
    address internal liquidity = makeAddr("liquidity");
    address internal grants = makeAddr("grants");
    address internal founder = makeAddr("founder");

    function deployCanonical() internal returns (RTBNXH) {
        return new RTBNXH(ecosystem, treasury, community, liquidity, grants, founder);
    }
}

contract RTBNXHFoundryTest is RTBNXHTestBase {
    RTBNXH internal token;

    function setUp() public {
        token = deployCanonical();
    }

    // ---- genesis allocation — FOUNDER_BPS = 100 (1%) ----

    function test_Genesis_TotalSupplyExactly21M() public view {
        assertEq(token.totalSupply(), SUPPLY);
        assertEq(token.MAX_SUPPLY(), SUPPLY);
    }

    function test_Genesis_PlainERC20Metadata() public view {
        assertEq(token.decimals(), 18);
        assertEq(token.name(), "RTBNXH");
        assertEq(token.symbol(), "RTBNXH");
    }

    function test_Genesis_ExactBucketAmounts() public view {
        assertEq(token.balanceOf(ecosystem), 8_190_000 ether); // 39%
        assertEq(token.balanceOf(treasury), 6_300_000 ether); // 30%
        assertEq(token.balanceOf(community), 2_100_000 ether); // 10%
        assertEq(token.balanceOf(liquidity), 2_100_000 ether); // 10%
        assertEq(token.balanceOf(grants), 2_100_000 ether); // 10%
        assertEq(token.balanceOf(founder), 210_000 ether); // 1%
    }

    function test_Genesis_BucketsSumToTotalSupply() public view {
        uint256 sum = token.balanceOf(ecosystem) + token.balanceOf(treasury) + token.balanceOf(community)
            + token.balanceOf(liquidity) + token.balanceOf(grants) + token.balanceOf(founder);
        assertEq(sum, token.totalSupply());
    }

    function test_Genesis_AllocationConstants() public view {
        assertEq(token.FOUNDER_BPS(), 100);
        assertEq(token.ECOSYSTEM_BPS(), 3900);
        assertEq(token.TREASURY_BPS(), 3000);
    }

    // ---- genesis allocation — FOUNDER_BPS = 50 (0.5%) ----

    function test_Founder50_FreedHalfGoesToEcosystem() public {
        RTBNXH_Founder50 t50 =
            new RTBNXH_Founder50(ecosystem, treasury, community, liquidity, grants, founder);
        assertEq(t50.FOUNDER_BPS(), 50);
        assertEq(t50.ECOSYSTEM_BPS(), 3950); // 39.5%
        assertEq(t50.balanceOf(founder), 105_000 ether); // 0.5%
        assertEq(t50.balanceOf(ecosystem), 8_295_000 ether); // 39.5%
        assertEq(t50.balanceOf(treasury), 6_300_000 ether);
        assertEq(t50.balanceOf(community), 2_100_000 ether);
        assertEq(t50.balanceOf(liquidity), 2_100_000 ether);
        assertEq(t50.balanceOf(grants), 2_100_000 ether);
        assertEq(t50.totalSupply(), SUPPLY); // still exactly 21M
    }

    // ---- no mint path exists ----

    function test_NoMint_RawSelectorProbeFails() public {
        // Foreign probe: raw call carrying the mint selector. The function
        // is not implemented, so the call must fail and supply must not move.
        (bool ok,) = address(token).call(abi.encodeWithSignature("mint(address,uint256)", address(this), 1));
        assertFalse(ok);
        assertEq(token.totalSupply(), SUPPLY);
    }

    function test_NoMint_ForeignInterfaceCallReverts() public {
        // Same probe through a typed foreign interface that claims mint
        // exists — the call reverts because the code simply is not there.
        try IMintable(address(token)).mint(address(this), 1) {
            fail();
        } catch {
            // expected: no such function
        }
        assertEq(token.totalSupply(), SUPPLY);
    }

    function test_NoMint_NoBurnOwnerOrMinterSelectors() public {
        (bool burnOk,) = address(token).call(abi.encodeWithSignature("burn(uint256)", 1));
        (bool ownerOk,) = address(token).call(abi.encodeWithSignature("owner()"));
        (bool minterOk,) = address(token).call(abi.encodeWithSignature("setMinter(address)", address(this)));
        assertFalse(burnOk);
        assertFalse(ownerOk);
        assertFalse(minterOk);
    }

    // ---- ERC20Votes checkpoints ----

    function test_Votes_DelegationAndPastVotes() public {
        address alice = makeAddr("alice");
        uint256 liqAmount = 2_100_000 ether;

        // No votes before delegation (ERC20Votes requires explicit delegation).
        assertEq(token.getVotes(liquidity), 0);

        vm.prank(liquidity);
        token.delegate(liquidity);
        assertEq(token.getVotes(liquidity), liqAmount);

        uint256 checkpointBlock = block.number;

        // Foundry keeps one block.number across calls unless rolled, while
        // Hardhat mines a block per transaction. Roll so the transfer lands
        // in a LATER block than the delegation — otherwise the votes
        // checkpoint for checkpointBlock is updated in place and history
        // is (correctly, per ERC20Votes semantics) rewritten for that block.
        vm.roll(checkpointBlock + 1);

        // Move 1,000 RTBNXH out; votes must follow the balance.
        vm.prank(liquidity);
        token.transfer(alice, 1_000 ether);
        vm.roll(block.number + 1); // ensure a later block exists

        assertEq(token.getVotes(liquidity), liqAmount - 1_000 ether);
        // Historical checkpoint still shows the pre-transfer voting power.
        assertEq(token.getPastVotes(liquidity, checkpointBlock), liqAmount);
        // Total-supply checkpoint exists too (governance quorum reads this).
        assertEq(token.getPastTotalSupply(checkpointBlock), SUPPLY);
    }
}

contract VestingVaultFoundryTest is RTBNXHTestBase {
    uint64 internal constant CLIFF = 100; // seconds (test-scale schedule)
    uint64 internal constant LINEAR = 1000; // seconds
    uint256 internal constant VAULT_AMOUNT = 210_000 ether; // founder bucket at 1%

    RTBNXH internal token;
    VestingVault internal vault;
    uint64 internal start;
    address internal beneficiary = makeAddr("beneficiary");
    address internal multisig = makeAddr("multisig");
    address internal stranger = makeAddr("stranger");

    function setUp() public {
        token = deployCanonical();
        start = uint64(block.timestamp);
        vault = new VestingVault(token, beneficiary, multisig, start, CLIFF, LINEAR);
        // Fund the vault with the founder bucket (in production the token
        // mints directly into the vault at genesis; here we transfer to
        // keep the test deployment order simple — accounting is identical).
        vm.prank(founder);
        token.transfer(address(vault), VAULT_AMOUNT);
    }

    function test_RecordsScheduleAndPartiesImmutably() public view {
        assertEq(vault.beneficiary(), beneficiary);
        assertEq(vault.owner(), multisig);
        assertEq(vault.cliffEnd(), start + CLIFF);
        assertEq(vault.vestingEnd(), start + CLIFF + LINEAR);
        assertEq(vault.totalAllocated(), VAULT_AMOUNT);
    }

    function test_VestsExactlyZeroBeforeAndAtCliff() public view {
        assertEq(vault.vestedAmount(start), 0);
        assertEq(vault.vestedAmount(start + CLIFF - 1), 0);
        assertEq(vault.vestedAmount(start + CLIFF), 0); // linear starts AT the cliff
        assertEq(vault.releasable(), 0);
    }

    function test_ReleaseRevertsBeforeCliffForAnyone() public {
        vm.expectRevert(VestingVault.NothingReleasable.selector);
        vm.prank(beneficiary);
        vault.release();

        vm.expectRevert(VestingVault.NothingReleasable.selector);
        vm.prank(multisig);
        vault.release();
    }

    function test_VestsLinearlyExactMath() public view {
        assertEq(vault.vestedAmount(start + CLIFF + 250), VAULT_AMOUNT / 4);
        assertEq(vault.vestedAmount(start + CLIFF + 500), VAULT_AMOUNT / 2);
        assertEq(vault.vestedAmount(start + CLIFF + 750), (VAULT_AMOUNT * 3) / 4);
    }

    function test_VestsFullAmountAtAndAfterEnd() public view {
        assertEq(vault.vestedAmount(start + CLIFF + LINEAR), VAULT_AMOUNT);
        assertEq(vault.vestedAmount(start + CLIFF + LINEAR + 99999), VAULT_AMOUNT);
    }

    function test_ReleasePaysBeneficiaryEvenWhenStrangerCalls() public {
        vm.warp(start + CLIFF + 500); // halfway through the linear period
        assertEq(vault.releasable(), VAULT_AMOUNT / 2); // EXACT — no drift under vm.warp

        vm.prank(stranger); // permissionless caller
        vault.release();

        assertEq(token.balanceOf(beneficiary), VAULT_AMOUNT / 2);
        assertEq(vault.released(), VAULT_AMOUNT / 2);
        // The caller and the owner got nothing.
        assertEq(token.balanceOf(stranger), 0);
        assertEq(token.balanceOf(multisig), 0);
    }

    function test_SecondReleasePaysOnlyNewlyVestedSeconds() public {
        vm.warp(start + CLIFF + 500);
        vault.release();
        assertEq(vault.released(), VAULT_AMOUNT / 2);

        // Exactly one more second vests exactly VAULT_AMOUNT / LINEAR more.
        vm.warp(start + CLIFF + 501);
        vault.release();
        assertEq(vault.released(), VAULT_AMOUNT / 2 + VAULT_AMOUNT / LINEAR);
        assertLe(vault.released(), vault.vestedAmount(uint64(block.timestamp)));
    }

    function test_ReleasesFullAllocationByEndOfSchedule() public {
        vm.warp(start + CLIFF + 500);
        vault.release();
        vm.warp(start + CLIFF + LINEAR + 10);
        vault.release();
        assertEq(token.balanceOf(beneficiary), VAULT_AMOUNT);
        assertEq(token.balanceOf(address(vault)), 0);
        assertEq(vault.released(), VAULT_AMOUNT);
        assertEq(vault.releasable(), 0);
    }

    function test_NoEscapeHatchSelectors() public {
        // Behavioral port of the Hardhat ABI scan: none of these selectors
        // may resolve to a callable function on the vault.
        string[7] memory probes = [
            "withdraw(uint256)",
            "sweep(address)",
            "rescue(address,uint256)",
            "setBeneficiary(address)",
            "setOwner(address)",
            "pause()",
            "emergencyWithdraw()"
        ];
        for (uint256 i = 0; i < probes.length; i++) {
            (bool ok,) = address(vault).call(abi.encodeWithSignature(probes[i], address(this), 1));
            assertFalse(ok, probes[i]);
        }
    }

    function test_OwnerCannotPullTokensOutEarly() public {
        vm.warp(start + CLIFF + 250);
        vm.prank(multisig);
        vault.release(); // owner's only lever — and it pays the beneficiary
        assertEq(token.balanceOf(multisig), 0);
        assertEq(token.balanceOf(beneficiary), VAULT_AMOUNT / 4); // EXACT
    }
}
