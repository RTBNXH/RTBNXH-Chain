// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

// Phase 5 Mission 4 — FUZZ suite for the RTBNXH AMM (RtbnxhPair /
// RtbnxhLibrary, Uniswap V2 design, 0.3% fee on input).
//
//   * getAmountOut equals the constant-product-with-fee formula computed
//     independently in the test, and never reaches reserveOut;
//   * getAmountIn round-trips: the input required for the output of a
//     swap never exceeds the original input;
//   * live pair swaps pay out exactly the formula result, and the
//     reserve product k never decreases across a swap;
//   * asking for one wei more than the formula output reverts;
//   * mint/burn: first-mint LP equals sqrt(a0*a1) - MINIMUM_LIQUIDITY,
//     later mints are pro-rata, burning returns the pro-rata share, and
//     token balances across provider + pair are conserved throughout.

import {Test} from "forge-std/Test.sol";
import {RtbnxhFactory} from "../src/amm/RtbnxhFactory.sol";
import {RtbnxhPair} from "../src/amm/RtbnxhPair.sol";
import {RtbnxhLibrary} from "../src/amm/RtbnxhLibrary.sol";
import {RtbnxhMath} from "../src/amm/RtbnxhMath.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

contract AMMFuzzTest is Test {
    RtbnxhFactory internal factory;
    MockERC20 internal tokenA;
    MockERC20 internal tokenB;
    RtbnxhPair internal pair;
    address internal provider = makeAddr("provider");
    address internal trader = makeAddr("trader");
    address internal feeSetter = makeAddr("feeSetter");

    MockERC20 internal token0;
    MockERC20 internal token1;

    function setUp() public {
        factory = new RtbnxhFactory(feeSetter);
        tokenA = new MockERC20("Token A", "TKA", 18);
        tokenB = new MockERC20("Token B", "TKB", 18);
        pair = RtbnxhPair(factory.createPair(address(tokenA), address(tokenB)));
        token0 = MockERC20(pair.token0());
        token1 = MockERC20(pair.token1());
    }

    function _seed(uint256 amount0, uint256 amount1) internal returns (uint256 liquidity) {
        token0.mint(provider, amount0);
        token1.mint(provider, amount1);
        vm.prank(provider);
        token0.transfer(address(pair), amount0);
        vm.prank(provider);
        token1.transfer(address(pair), amount1);
        liquidity = pair.mint(provider);
    }

    // ---- pure pricing math ----

    function testFuzz_GetAmountOutMatchesFormula(uint256 inSeed, uint256 rInSeed, uint256 rOutSeed)
        public
        pure
    {
        uint256 reserveIn = bound(rInSeed, 1e6, 1e30);
        uint256 reserveOut = bound(rOutSeed, 1e6, 1e30);
        uint256 amountIn = bound(inSeed, 1, 1e24);

        uint256 out = RtbnxhLibrary.getAmountOut(amountIn, reserveIn, reserveOut);
        uint256 expected = (amountIn * 997 * reserveOut) / (reserveIn * 1000 + amountIn * 997);
        assertEq(out, expected);
        assertLt(out, reserveOut); // a swap can never drain the pool
    }

    function testFuzz_GetAmountInRoundTrips(uint256 inSeed, uint256 rInSeed, uint256 rOutSeed)
        public
        pure
    {
        uint256 reserveIn = bound(rInSeed, 1e12, 1e30);
        uint256 reserveOut = bound(rOutSeed, 1e12, 1e30);
        uint256 amountIn = bound(inSeed, 1e6, 1e24);

        uint256 out = RtbnxhLibrary.getAmountOut(amountIn, reserveIn, reserveOut);
        if (out == 0) return; // degenerate: fee+rounding eat a dust input
        uint256 requiredIn = RtbnxhLibrary.getAmountIn(out, reserveIn, reserveOut);
        // Buying back exactly `out` never costs more than the input that
        // produced it (both round in the pool's favor).
        assertLe(requiredIn, amountIn);
        assertGt(requiredIn, 0);
    }

    function testFuzz_QuoteIsProportional(uint256 amtSeed, uint256 rASeed, uint256 rBSeed)
        public
        pure
    {
        uint256 reserveA = bound(rASeed, 1, 1e30);
        uint256 reserveB = bound(rBSeed, 1, 1e30);
        uint256 amountA = bound(amtSeed, 1, 1e24);
        uint256 q = RtbnxhLibrary.quote(amountA, reserveA, reserveB);
        assertEq(q, (amountA * reserveB) / reserveA);
    }

    // ---- live swaps against a real pair ----

    function testFuzz_SwapPaysFormulaOutputAndKNeverDecreases(
        uint256 seed0,
        uint256 seed1,
        uint256 swapSeed
    ) public {
        uint256 amount0 = bound(seed0, 1e12, 1e24);
        uint256 amount1 = bound(seed1, 1e12, 1e24);
        _seed(amount0, amount1);

        (uint112 r0, uint112 r1,) = pair.getReserves();
        uint256 kBefore = uint256(r0) * uint256(r1);

        bool zeroForOne = swapSeed % 2 == 0;
        uint256 reserveIn = zeroForOne ? r0 : r1;
        uint256 reserveOut = zeroForOne ? r1 : r0;
        uint256 amountIn = bound(swapSeed >> 8, 1, reserveIn / 2);
        uint256 expectedOut = RtbnxhLibrary.getAmountOut(amountIn, reserveIn, reserveOut);
        vm.assume(expectedOut > 0);

        MockERC20 inToken = zeroForOne ? token0 : token1;
        MockERC20 outToken = zeroForOne ? token1 : token0;
        inToken.mint(trader, amountIn);
        vm.prank(trader);
        inToken.transfer(address(pair), amountIn);

        uint256 traderOutBefore = outToken.balanceOf(trader);
        if (zeroForOne) {
            pair.swap(0, expectedOut, trader, "");
        } else {
            pair.swap(expectedOut, 0, trader, "");
        }

        // Paid exactly the formula result — never more.
        assertEq(outToken.balanceOf(trader) - traderOutBefore, expectedOut);

        (uint112 nr0, uint112 nr1,) = pair.getReserves();
        uint256 kAfter = uint256(nr0) * uint256(nr1);
        assertGe(kAfter, kBefore); // the fee keeps k non-decreasing
    }

    function testFuzz_SwapAboveFormulaOutputReverts(uint256 seed0, uint256 seed1, uint256 swapSeed)
        public
    {
        uint256 amount0 = bound(seed0, 1e12, 1e24);
        uint256 amount1 = bound(seed1, 1e12, 1e24);
        _seed(amount0, amount1);

        (uint112 r0, uint112 r1,) = pair.getReserves();
        uint256 amountIn = bound(swapSeed, 1, uint256(r0) / 2);
        uint256 expectedOut = RtbnxhLibrary.getAmountOut(amountIn, r0, r1);
        vm.assume(expectedOut > 0);

        token0.mint(trader, amountIn);
        vm.prank(trader);
        token0.transfer(address(pair), amountIn);

        // One wei more than the formula allows must violate the pair's
        // fee-adjusted invariant and revert.
        vm.expectRevert("RTBNXH Pair: invariant K violated");
        pair.swap(0, expectedOut + 1, trader, "");
    }

    // ---- liquidity mint / burn ----

    function testFuzz_FirstMintLocksMinimumAndMatchesSqrt(uint256 seed0, uint256 seed1) public {
        uint256 amount0 = bound(seed0, 1e8, 1e24);
        uint256 amount1 = bound(seed1, 1e8, 1e24);
        uint256 liquidity = _seed(amount0, amount1);

        uint256 expected = RtbnxhMath.sqrt(amount0 * amount1) - pair.MINIMUM_LIQUIDITY();
        assertEq(liquidity, expected);
        assertEq(pair.balanceOf(provider), expected);
        assertEq(pair.balanceOf(pair.LOCK_ADDRESS()), pair.MINIMUM_LIQUIDITY());
        assertEq(pair.totalSupply(), expected + pair.MINIMUM_LIQUIDITY());
        (uint112 r0, uint112 r1,) = pair.getReserves();
        assertEq(uint256(r0), amount0);
        assertEq(uint256(r1), amount1);
    }

    function testFuzz_MintBurnSymmetryAndConservation(uint256 seed0, uint256 seed1, uint256 burnSeed)
        public
    {
        uint256 amount0 = bound(seed0, 1e12, 1e24);
        uint256 amount1 = bound(seed1, 1e12, 1e24);
        uint256 liquidity = _seed(amount0, amount1);

        // Conservation before burn: provider + pair hold everything minted.
        assertEq(token0.balanceOf(provider) + token0.balanceOf(address(pair)), amount0);
        assertEq(token1.balanceOf(provider) + token1.balanceOf(address(pair)), amount1);

        // Burn a fuzzed fraction of the provider's LP.
        uint256 burnAmount = bound(burnSeed, liquidity / 100 + 1, liquidity);
        vm.prank(provider);
        pair.transfer(address(pair), burnAmount);
        (uint256 out0, uint256 out1) = pair.burn(provider);

        // Pro-rata against pre-burn reserves and supply.
        uint256 supplyBefore = liquidity + pair.MINIMUM_LIQUIDITY();
        assertEq(out0, (burnAmount * amount0) / supplyBefore);
        assertEq(out1, (burnAmount * amount1) / supplyBefore);
        assertLe(out0, amount0);
        assertLe(out1, amount1);

        // Conservation still holds after the burn.
        assertEq(token0.balanceOf(provider) + token0.balanceOf(address(pair)), amount0);
        assertEq(token1.balanceOf(provider) + token1.balanceOf(address(pair)), amount1);
        assertEq(pair.balanceOf(provider), liquidity - burnAmount);
    }

    function testFuzz_SecondMintIsProRata(uint256 seed0, uint256 seed1, uint256 seed2, uint256 seed3)
        public
    {
        uint256 amount0 = bound(seed0, 1e12, 1e24);
        uint256 amount1 = bound(seed1, 1e12, 1e24);
        _seed(amount0, amount1);

        address provider2 = makeAddr("provider2");
        // Second deposit is proportional to the pool (10–20% of reserves),
        // so the pro-rata LP amount is never dust that floors to zero.
        uint256 add0 = amount0 / 10 + bound(seed2, 0, amount0 / 10);
        uint256 add1 = amount1 / 10 + bound(seed3, 0, amount1 / 10);
        token0.mint(provider2, add0);
        token1.mint(provider2, add1);

        uint256 supplyBefore = pair.totalSupply();
        vm.prank(provider2);
        token0.transfer(address(pair), add0);
        vm.prank(provider2);
        token1.transfer(address(pair), add1);
        uint256 liquidity2 = pair.mint(provider2);

        uint256 expected = RtbnxhMath.min(
            (add0 * supplyBefore) / amount0, (add1 * supplyBefore) / amount1
        );
        assertEq(liquidity2, expected);
        assertGt(liquidity2, 0);
    }
}
