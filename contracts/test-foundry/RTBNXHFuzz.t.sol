// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

// Phase 5 Mission 4 — FUZZ suite for RTBNXH + VestingVault.
//
// Where RTBNXH.t.sol pins exact values for fixed scenarios, this suite
// checks the same guarantees over randomized inputs:
//   * transfer conservation — tokens are neither created nor destroyed by
//     any transfer sequence, and no balance ever exceeds total supply;
//   * approve/transferFrom bounds — a spender can never move more than
//     min(allowance, balance), and finite allowances decrease exactly;
//   * delegation/votes consistency — getVotes always equals the sum of
//     balances of the accounts delegating to that delegatee;
//   * permit — a valid signature works exactly once; replay is rejected;
//   * VestingVault — vestedAmount is monotonic and never exceeds the
//     allocation; release() never pays more than vested, never pays anyone
//     but the beneficiary, and pays out the full allocation by the end.

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {RTBNXH} from "../src/RTBNXH.sol";
import {VestingVault} from "../src/VestingVault.sol";

/// @dev Test-only mintable token so vesting fuzz does not need to deploy
///      the full genesis token on every run. VestingVault only relies on
///      the IERC20 surface.
contract FuzzMintableERC20 is ERC20 {
    constructor() ERC20("FuzzToken", "FUZZ") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

abstract contract TokenFuzzBase is Test {
    uint256 internal constant SUPPLY = 21_000_000 ether;

    address internal ecosystem = makeAddr("ecosystem");
    address internal treasury = makeAddr("treasury");
    address internal community = makeAddr("community");
    address internal liquidity = makeAddr("liquidity");
    address internal grants = makeAddr("grants");
    address internal founder = makeAddr("founder");

    RTBNXH internal token;
    address[4] internal actors;

    function setUp() public virtual {
        token = new RTBNXH(ecosystem, treasury, community, liquidity, grants, founder);
        for (uint256 i = 0; i < actors.length; i++) {
            actors[i] = makeAddr(string(abi.encodePacked("actor", vm.toString(i))));
            vm.prank(liquidity);
            token.transfer(actors[i], 100_000 ether);
        }
    }

    function _sumTracked() internal view returns (uint256 sum) {
        sum = token.balanceOf(ecosystem) + token.balanceOf(treasury) + token.balanceOf(community)
            + token.balanceOf(liquidity) + token.balanceOf(grants) + token.balanceOf(founder);
        for (uint256 i = 0; i < actors.length; i++) {
            sum += token.balanceOf(actors[i]);
        }
    }
}

contract RTBNXHFuzzTest is TokenFuzzBase {
    // ---- transfer conservation & bounds ----

    function testFuzz_TransferWithinBalanceConserves(uint256 fromSeed, uint256 toSeed, uint256 amount)
        public
    {
        address from = actors[bound(fromSeed, 0, actors.length - 1)];
        address to = actors[bound(toSeed, 0, actors.length - 1)];
        uint256 amt = bound(amount, 0, token.balanceOf(from));
        uint256 fromBefore = token.balanceOf(from);
        uint256 toBefore = token.balanceOf(to);

        vm.prank(from);
        token.transfer(to, amt);

        if (from == to) {
            assertEq(token.balanceOf(from), fromBefore);
        } else {
            assertEq(token.balanceOf(from), fromBefore - amt);
            assertEq(token.balanceOf(to), toBefore + amt);
        }
        assertEq(_sumTracked(), SUPPLY);
        assertEq(token.totalSupply(), SUPPLY);
        assertLe(token.balanceOf(to), SUPPLY);
    }

    function testFuzz_TransferAboveBalanceReverts(uint256 fromSeed, uint256 toSeed, uint256 excess)
        public
    {
        address from = actors[bound(fromSeed, 0, actors.length - 1)];
        address to = actors[bound(toSeed, 0, actors.length - 1)];
        uint256 bal = token.balanceOf(from);
        uint256 amt = bal + bound(excess, 1, SUPPLY);

        vm.prank(from);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, from, bal, amt)
        );
        token.transfer(to, amt);
        assertEq(_sumTracked(), SUPPLY);
    }

    // ---- approve / transferFrom bounds ----

    function testFuzz_TransferFromNeverExceedsAllowance(
        uint256 ownerSeed,
        uint256 spenderSeed,
        uint256 allowanceSeed,
        uint256 spendSeed
    ) public {
        address owner = actors[bound(ownerSeed, 0, actors.length - 1)];
        address spender = actors[bound(spenderSeed, 0, actors.length - 1)];
        address recipient = makeAddr("recipient");
        uint256 ownerBal = token.balanceOf(owner);
        uint256 allowance = bound(allowanceSeed, 0, ownerBal);
        uint256 spend = bound(spendSeed, 0, ownerBal * 2 + 1);

        vm.prank(owner);
        token.approve(spender, allowance);

        vm.prank(spender);
        if (spend > allowance) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    IERC20Errors.ERC20InsufficientAllowance.selector, spender, allowance, spend
                )
            );
            token.transferFrom(owner, recipient, spend);
            assertEq(token.balanceOf(recipient), 0);
        } else {
            token.transferFrom(owner, recipient, spend);
            assertEq(token.balanceOf(recipient), spend);
            assertEq(token.balanceOf(owner), ownerBal - spend);
            // Finite allowance decreases by exactly the spent amount.
            assertEq(token.allowance(owner, spender), allowance - spend);
        }
    }

    function testFuzz_InfiniteAllowanceIsNotDecremented(uint256 ownerSeed, uint256 spendSeed)
        public
    {
        address owner = actors[bound(ownerSeed, 0, actors.length - 1)];
        address spender = makeAddr("spenderInf");
        address recipient = makeAddr("recipientInf");
        uint256 spend = bound(spendSeed, 0, token.balanceOf(owner));

        vm.prank(owner);
        token.approve(spender, type(uint256).max);
        vm.prank(spender);
        token.transferFrom(owner, recipient, spend);

        assertEq(token.allowance(owner, spender), type(uint256).max);
        assertEq(token.balanceOf(recipient), spend);
    }

    // ---- delegation / votes consistency ----

    function testFuzz_VotesTrackDelegatedBalances(uint256 seed) public {
        address[5] memory delegatees;
        for (uint256 i = 0; i < 4; i++) delegatees[i] = actors[i];
        delegatees[4] = makeAddr("externalDelegatee");

        // Random sequence of delegations and transfers among the actors.
        for (uint256 step = 0; step < 12; step++) {
            uint256 rnd = uint256(keccak256(abi.encode(seed, step)));
            uint256 actorIdx = rnd % actors.length;
            address actor = actors[actorIdx];
            if (rnd % 2 == 0) {
                address d = delegatees[(rnd >> 8) % delegatees.length];
                vm.prank(actor);
                token.delegate(d);
            } else {
                address to = actors[(rnd >> 16) % actors.length];
                uint256 amt = bound(rnd >> 32, 0, token.balanceOf(actor));
                vm.prank(actor);
                token.transfer(to, amt);
            }
            vm.roll(block.number + 1);
        }

        // Expected votes: for each delegatee, sum of balances of actors
        // whose current delegate is that delegatee. (Only actors hold
        // delegable balances in this test; buckets never delegate.)
        for (uint256 d = 0; d < delegatees.length; d++) {
            uint256 expected = 0;
            for (uint256 a = 0; a < actors.length; a++) {
                if (token.delegates(actors[a]) == delegatees[d]) {
                    expected += token.balanceOf(actors[a]);
                }
            }
            assertEq(token.getVotes(delegatees[d]), expected);
        }
        // Total voting power can never exceed supply.
        uint256 totalVotes = 0;
        for (uint256 d = 0; d < delegatees.length; d++) {
            totalVotes += token.getVotes(delegatees[d]);
        }
        assertLe(totalVotes, SUPPLY);
        assertEq(_sumTracked(), SUPPLY);
    }

    // ---- permit: works once, replay rejected ----

    function testFuzz_PermitReplayRejected(uint256 valueSeed) public {
        (address owner, uint256 ownerKey) = makeAddrAndKey("permitOwner");
        vm.prank(liquidity);
        token.transfer(owner, 10_000 ether);

        address spender = makeAddr("permitSpender");
        uint256 value = bound(valueSeed, 0, 10_000 ether);
        uint256 deadline = block.timestamp + 1 days;
        uint256 nonce = token.nonces(owner);

        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                spender,
                value,
                nonce,
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, digest);

        // First use succeeds and sets the exact allowance.
        token.permit(owner, spender, value, deadline, v, r, s);
        assertEq(token.allowance(owner, spender), value);
        assertEq(token.nonces(owner), nonce + 1);

        // Replay with the same signature must revert (nonce consumed).
        vm.expectRevert();
        token.permit(owner, spender, value, deadline, v, r, s);
        assertEq(token.allowance(owner, spender), value);
    }

    function testFuzz_PermitWrongValueRejected(uint256 valueSeed, uint256 wrongSeed) public {
        (address owner, uint256 ownerKey) = makeAddrAndKey("permitOwner2");
        vm.prank(liquidity);
        token.transfer(owner, 10_000 ether);

        address spender = makeAddr("permitSpender2");
        uint256 value = bound(valueSeed, 0, 10_000 ether);
        uint256 wrong = value + bound(wrongSeed, 1, 10_000 ether);
        uint256 deadline = block.timestamp + 1 days;

        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                spender,
                value,
                token.nonces(owner),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, digest);

        // Signature was made over `value`; presenting it for `wrong` fails.
        vm.expectRevert();
        token.permit(owner, spender, wrong, deadline, v, r, s);
        assertEq(token.allowance(owner, spender), 0);
    }
}

contract VestingVaultFuzzTest is Test {
    address internal beneficiary = makeAddr("beneficiary");
    address internal multisig = makeAddr("multisig");
    address internal stranger = makeAddr("stranger");

    function _deployVault(uint64 cliff, uint64 linear, uint256 amount)
        internal
        returns (FuzzMintableERC20 tok, VestingVault vault, uint64 start)
    {
        tok = new FuzzMintableERC20();
        start = uint64(block.timestamp);
        vault = new VestingVault(tok, beneficiary, multisig, start, cliff, linear);
        tok.mint(address(vault), amount);
    }

    function testFuzz_VestedMonotonicBoundedAndZeroBeforeCliff(
        uint64 cliffSeed,
        uint64 linearSeed,
        uint256 amountSeed,
        uint256 t1Seed,
        uint256 t2Seed
    ) public {
        uint64 cliff = uint64(bound(cliffSeed, 0, 1_000_000));
        uint64 linear = uint64(bound(linearSeed, 0, 1_000_000));
        uint256 amount = bound(amountSeed, 1, 10_000_000 ether);
        (FuzzMintableERC20 tok, VestingVault vault, uint64 start) = _deployVault(cliff, linear, amount);
        assertEq(address(tok), address(vault.token()));

        uint256 horizon = uint256(start) + uint256(cliff) + uint256(linear) + 10_000;
        uint64 t1 = uint64(bound(t1Seed, 0, horizon));
        uint64 t2 = uint64(bound(t2Seed, 0, horizon));
        if (t2 < t1) (t1, t2) = (t2, t1);

        uint256 v1 = vault.vestedAmount(t1);
        uint256 v2 = vault.vestedAmount(t2);
        assertLe(v1, v2); // monotonic
        assertLe(v2, amount); // never exceeds the allocation
        assertEq(vault.totalAllocated(), amount);
        if (t1 < vault.cliffEnd()) {
            assertEq(v1, 0); // nothing vests before the cliff
        }
        if (t2 >= vault.vestingEnd()) {
            assertEq(v2, amount); // everything vested at/after the end
        }
    }

    function testFuzz_ReleaseSequenceNeverExceedsVested(uint256 seed) public {
        uint256 amount = 1_000_000 ether;
        (, VestingVault vault, uint64 start) = _deployVault(500, 5_000, amount);
        address[3] memory callers = [beneficiary, multisig, stranger];

        for (uint256 step = 0; step < 10; step++) {
            uint256 rnd = uint256(keccak256(abi.encode(seed, step)));
            vm.warp(block.timestamp + bound(rnd, 0, 900));
            vm.prank(callers[step % callers.length]);
            try vault.release() {} catch {}
            // After every step: released never exceeds vested now, the
            // beneficiary holds exactly what was released, and nobody else
            // ever received anything.
            assertLe(vault.released(), vault.vestedAmount(uint64(block.timestamp)));
            assertEq(vault.token().balanceOf(beneficiary), vault.released());
            assertEq(vault.token().balanceOf(multisig), 0);
            assertEq(vault.token().balanceOf(stranger), 0);
        }

        // Past the end, the full allocation must come out exactly. (The
        // loop's warps may already have carried time past the end and
        // released everything, so tolerate NothingReleasable here.)
        vm.warp(uint256(start) + 500 + 5_000 + 1);
        try vault.release() {} catch {}
        assertEq(vault.released(), amount);
        assertEq(vault.token().balanceOf(beneficiary), amount);
        assertEq(vault.token().balanceOf(address(vault)), 0);
        assertEq(vault.releasable(), 0);
    }

    function testFuzz_ReleaseAtOrAfterEndPaysFullAllocation(
        uint64 cliffSeed,
        uint64 linearSeed,
        uint256 amountSeed,
        uint256 overshootSeed
    ) public {
        uint64 cliff = uint64(bound(cliffSeed, 0, 100_000));
        uint64 linear = uint64(bound(linearSeed, 0, 100_000));
        uint256 amount = bound(amountSeed, 1, 10_000_000 ether);
        (, VestingVault vault, ) = _deployVault(cliff, linear, amount);

        vm.warp(uint256(vault.vestingEnd()) + bound(overshootSeed, 0, 100_000));
        vm.prank(stranger); // permissionless caller still pays only the beneficiary
        vault.release();

        assertEq(vault.released(), amount);
        assertEq(vault.token().balanceOf(beneficiary), amount);
        assertEq(vault.token().balanceOf(stranger), 0);
        assertEq(vault.token().balanceOf(address(vault)), 0);
    }

    function testFuzz_PartialReleasePaysExactlyReleasable(
        uint64 cliffSeed,
        uint64 linearSeed,
        uint256 amountSeed,
        uint256 warpSeed
    ) public {
        uint64 cliff = uint64(bound(cliffSeed, 1, 100_000));
        uint64 linear = uint64(bound(linearSeed, 1, 100_000));
        uint256 amount = bound(amountSeed, 1, 10_000_000 ether);
        (, VestingVault vault, uint64 start) = _deployVault(cliff, linear, amount);

        uint64 t = uint64(bound(warpSeed, uint256(start) + cliff, uint256(start) + cliff + linear - 1));
        vm.warp(t);
        uint256 expected = vault.releasable();
        if (expected == 0) {
            vm.expectRevert(VestingVault.NothingReleasable.selector);
            vault.release();
        } else {
            vault.release();
            assertEq(vault.released(), expected);
            assertEq(vault.token().balanceOf(beneficiary), expected);
            assertLe(vault.released(), vault.vestedAmount(t));
        }
    }
}
