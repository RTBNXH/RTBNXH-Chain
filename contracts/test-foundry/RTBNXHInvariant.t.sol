// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

// Phase 5 Mission 4 — INVARIANT suite for RTBNXH + VestingVault.
//
// A handler drives randomized sequences of transfers, transferFroms,
// delegations, time warps and vault releases against a production-shaped
// deployment (five VestingVaults funded at genesis by the token
// constructor, liquidity in a plain wallet — exactly what deploy.js
// builds). After every action Foundry checks:
//   * totalSupply is still exactly 21,000,000 RTBNXH;
//   * the balances of every address that can possibly hold tokens (the
//     tracked set) sum to totalSupply — nothing created, nothing lost;
//   * no single balance exceeds totalSupply;
//   * each vault's released amount never exceeds its vested amount, and
//     each beneficiary's balance equals exactly what its vault released;
//   * aggregate voting power never exceeds totalSupply.

import {Test} from "forge-std/Test.sol";
import {RTBNXH} from "../src/RTBNXH.sol";
import {VestingVault} from "../src/VestingVault.sol";

contract RTBNXHHandler is Test {
    RTBNXH public token;
    VestingVault[5] public vaults;
    address[5] public beneficiaries;
    address public liquidity;
    address[4] public actors;

    constructor(
        RTBNXH token_,
        VestingVault[5] memory vaults_,
        address[5] memory beneficiaries_,
        address liquidity_,
        address[4] memory actors_
    ) {
        token = token_;
        vaults = vaults_;
        beneficiaries = beneficiaries_;
        liquidity = liquidity_;
        actors = actors_;
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = actors[bound(fromSeed, 0, actors.length - 1)];
        address to = actors[bound(toSeed, 0, actors.length - 1)];
        uint256 amt = bound(amount, 0, token.balanceOf(from));
        vm.prank(from);
        token.transfer(to, amt);
    }

    function approveAndTransferFrom(uint256 ownerSeed, uint256 spenderSeed, uint256 amount)
        external
    {
        address owner = actors[bound(ownerSeed, 0, actors.length - 1)];
        address spender = actors[bound(spenderSeed, 0, actors.length - 1)];
        uint256 amt = bound(amount, 0, token.balanceOf(owner));
        vm.prank(owner);
        token.approve(spender, amt);
        vm.prank(spender);
        token.transferFrom(owner, spender, amt);
    }

    function delegate(uint256 actorSeed, uint256 delegateeSeed) external {
        address actor = actors[bound(actorSeed, 0, actors.length - 1)];
        address delegatee = actors[bound(delegateeSeed, 0, actors.length - 1)];
        vm.prank(actor);
        token.delegate(delegatee);
    }

    function warpAndRelease(uint256 vaultSeed, uint256 secondsForward) external {
        VestingVault vault = vaults[bound(vaultSeed, 0, vaults.length - 1)];
        vm.warp(block.timestamp + bound(secondsForward, 0, 2 days));
        try vault.release() {} catch {}
    }

    function rollBlocks(uint256 blocksForward) external {
        vm.roll(block.number + bound(blocksForward, 1, 20));
    }
}

contract RTBNXHInvariantTest is Test {
    uint256 internal constant SUPPLY = 21_000_000 ether;

    RTBNXH internal token;
    VestingVault[5] internal vaults;
    address[5] internal beneficiaries;
    address internal liquidity = makeAddr("liquidity");
    address internal multisig = makeAddr("multisig");
    address[4] internal actors;
    RTBNXHHandler internal handler;

    // Genesis bucket amounts (FOUNDER_BPS = 100), in vault order:
    // ecosystem, treasury, community, grants, founder.
    uint256[5] internal bucketAmounts = [
        8_190_000 ether,
        6_300_000 ether,
        2_100_000 ether,
        2_100_000 ether,
        210_000 ether
    ];

    function setUp() public {
        uint64 start = uint64(block.timestamp);
        // Production-shaped schedules at test scale: founder 12mo/36mo is
        // compressed to cliff 1000s / linear 3000s; the others vary so the
        // handler's warps cross cliffs at different points.
        uint64[5] memory cliffs = [uint64(500), uint64(2000), uint64(100), uint64(750), uint64(1000)];
        uint64[5] memory linears = [uint64(5000), uint64(9000), uint64(2000), uint64(4000), uint64(3000)];

        // The token constructor mints into the vault addresses, but each
        // vault needs the token address at construction — so predict the
        // vault addresses (this contract's next five CREATE nonces after
        // the token's), deploy the token against those predictions, then
        // deploy the vaults at exactly the predicted addresses. Minting to
        // an address before its contract exists is fine: it is a balance.
        uint64 nonce = vm.getNonce(address(this));
        VestingVault[5] memory vs;
        address[5] memory vaultAddrs;
        for (uint256 i = 0; i < 5; i++) {
            beneficiaries[i] = makeAddr(string(abi.encodePacked("beneficiary", vm.toString(i))));
            vaultAddrs[i] = vm.computeCreateAddress(address(this), nonce + 1 + i);
        }
        // Deploy the token first (consumes `nonce`) with the predicted
        // vault addresses as its allocation buckets.
        token = new RTBNXH(
            vaultAddrs[0], vaultAddrs[1], vaultAddrs[2], liquidity, vaultAddrs[3], vaultAddrs[4]
        );
        for (uint256 i = 0; i < 5; i++) {
            vs[i] = new VestingVault(
                token, beneficiaries[i], multisig, start, cliffs[i], linears[i]
            );
            require(address(vs[i]) == vaultAddrs[i], "vault address prediction failed");
            vaults[i] = vs[i];
        }

        for (uint256 i = 0; i < actors.length; i++) {
            actors[i] = makeAddr(string(abi.encodePacked("invActor", vm.toString(i))));
            vm.prank(liquidity);
            token.transfer(actors[i], 50_000 ether);
        }

        handler = new RTBNXHHandler(token, vaults, beneficiaries, liquidity, actors);
        targetContract(address(handler));
    }

    function _trackedSum() internal view returns (uint256 sum) {
        sum = token.balanceOf(liquidity);
        for (uint256 i = 0; i < 5; i++) {
            sum += token.balanceOf(address(vaults[i]));
            sum += token.balanceOf(beneficiaries[i]);
        }
        for (uint256 i = 0; i < actors.length; i++) {
            sum += token.balanceOf(actors[i]);
        }
    }

    function invariant_TotalSupplyConstant() public view {
        assertEq(token.totalSupply(), SUPPLY);
    }

    function invariant_ConservationAcrossTrackedSet() public view {
        assertEq(_trackedSum(), SUPPLY);
    }

    function invariant_NoBalanceExceedsSupply() public view {
        assertLe(token.balanceOf(liquidity), SUPPLY);
        for (uint256 i = 0; i < 5; i++) {
            assertLe(token.balanceOf(address(vaults[i])), SUPPLY);
            assertLe(token.balanceOf(beneficiaries[i]), SUPPLY);
        }
        for (uint256 i = 0; i < actors.length; i++) {
            assertLe(token.balanceOf(actors[i]), SUPPLY);
        }
    }

    function invariant_VaultAccounting() public view {
        for (uint256 i = 0; i < 5; i++) {
            VestingVault v = vaults[i];
            // Released never exceeds vested at the current time.
            assertLe(v.released(), v.vestedAmount(uint64(block.timestamp)));
            // Vault balance + released always equals the genesis bucket.
            assertEq(token.balanceOf(address(v)) + v.released(), bucketAmounts[i]);
            // The beneficiary holds exactly what the vault released to it
            // (beneficiaries receive tokens from nowhere else).
            assertEq(token.balanceOf(beneficiaries[i]), v.released());
        }
    }

    function invariant_VotingPowerBounded() public view {
        uint256 total = 0;
        for (uint256 i = 0; i < actors.length; i++) {
            total += token.getVotes(actors[i]);
        }
        assertLe(total, SUPPLY);
    }
}
