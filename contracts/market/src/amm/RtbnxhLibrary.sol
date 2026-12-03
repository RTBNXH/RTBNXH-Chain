// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {IRtbnxhPair} from "./interfaces.sol";
import {RtbnxhPair} from "./RtbnxhPair.sol";
import {RtbnxhMath} from "./RtbnxhMath.sol";

/// @notice Pricing and addressing helpers for the RTBNXH AMM (V2 design).
/// Swap math, with the 0.3% fee taken on the input:
///   amountOut = (amountIn * 997 * reserveOut) / (reserveIn * 1000 + amountIn * 997)
library RtbnxhLibrary {
    /// @notice Returns the sorted (token0, token1) order used by pairs.
    function sortTokens(address tokenA, address tokenB)
        internal
        pure
        returns (address token0, address token1)
    {
        require(tokenA != tokenB, "RTBNXH Library: identical addresses");
        (token0, token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        require(token0 != address(0), "RTBNXH Library: zero address");
    }

    /// @notice Deterministic CREATE2 address of the pair for two tokens.
    /// The init code hash is computed from the pair's creation code at
    /// compile/link time rather than hardcoded, so it can never drift from
    /// the deployed bytecode in this project.
    function pairFor(address factory, address tokenA, address tokenB)
        internal
        pure
        returns (address pair)
    {
        (address token0, address token1) = sortTokens(tokenA, tokenB);
        bytes32 initCodeHash = keccak256(type(RtbnxhPair).creationCode);
        pair = address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            hex"ff",
                            factory,
                            keccak256(abi.encodePacked(token0, token1)),
                            initCodeHash
                        )
                    )
                )
            )
        );
    }

    function getReserves(address factory, address tokenA, address tokenB)
        internal
        view
        returns (uint256 reserveA, uint256 reserveB)
    {
        (address token0, ) = sortTokens(tokenA, tokenB);
        (uint112 reserve0, uint112 reserve1, ) = IRtbnxhPair(pairFor(factory, tokenA, tokenB))
            .getReserves();
        (reserveA, reserveB) = tokenA == token0
            ? (uint256(reserve0), uint256(reserve1))
            : (uint256(reserve1), uint256(reserve0));
    }

    /// @notice Equivalent amount of the other asset at the current price,
    /// ignoring the swap fee (for liquidity provisioning).
    function quote(uint256 amountA, uint256 reserveA, uint256 reserveB)
        internal
        pure
        returns (uint256 amountB)
    {
        require(amountA > 0, "RTBNXH Library: insufficient amount");
        require(reserveA > 0 && reserveB > 0, "RTBNXH Library: insufficient liquidity");
        amountB = (amountA * reserveB) / reserveA;
    }

    /// @notice Output for an exact input, with the 0.3% fee applied.
    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut)
        internal
        pure
        returns (uint256 amountOut)
    {
        require(amountIn > 0, "RTBNXH Library: insufficient input amount");
        require(reserveIn > 0 && reserveOut > 0, "RTBNXH Library: insufficient liquidity");
        uint256 amountInWithFee = amountIn * 997;
        uint256 numerator = amountInWithFee * reserveOut;
        uint256 denominator = reserveIn * 1000 + amountInWithFee;
        amountOut = numerator / denominator;
    }

    /// @notice Input required for an exact output, with the 0.3% fee applied.
    function getAmountIn(uint256 amountOut, uint256 reserveIn, uint256 reserveOut)
        internal
        pure
        returns (uint256 amountIn)
    {
        require(amountOut > 0, "RTBNXH Library: insufficient output amount");
        require(reserveIn > 0 && reserveOut > 0, "RTBNXH Library: insufficient liquidity");
        uint256 numerator = reserveIn * amountOut * 1000;
        uint256 denominator = (reserveOut - amountOut) * 997;
        amountIn = numerator / denominator + 1;
    }

    function getAmountsOut(address factory, uint256 amountIn, address[] memory path)
        internal
        view
        returns (uint256[] memory amounts)
    {
        require(path.length >= 2, "RTBNXH Library: invalid path");
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i = 0; i < path.length - 1; i++) {
            (uint256 reserveIn, uint256 reserveOut) = getReserves(factory, path[i], path[i + 1]);
            amounts[i + 1] = getAmountOut(amounts[i], reserveIn, reserveOut);
        }
    }

    function getAmountsIn(address factory, uint256 amountOut, address[] memory path)
        internal
        view
        returns (uint256[] memory amounts)
    {
        require(path.length >= 2, "RTBNXH Library: invalid path");
        amounts = new uint256[](path.length);
        amounts[amounts.length - 1] = amountOut;
        for (uint256 i = path.length - 1; i > 0; i--) {
            (uint256 reserveIn, uint256 reserveOut) = getReserves(factory, path[i - 1], path[i]);
            amounts[i - 1] = getAmountIn(amounts[i], reserveIn, reserveOut);
        }
    }

    // Re-exported so consumers (and tests) can reach sqrt/min through one import.
    function sqrt(uint256 y) internal pure returns (uint256) {
        return RtbnxhMath.sqrt(y);
    }
}
