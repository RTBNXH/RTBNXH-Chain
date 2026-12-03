// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {IRtbnxhFactory, IRtbnxhPair, IWETH} from "./interfaces.sol";
import {RtbnxhLibrary} from "./RtbnxhLibrary.sol";

/// @title RtbnxhRouter — user-facing liquidity and swap entry points.
/// @notice Part of the RTBNXH AMM: a clean implementation of the Uniswap V2
/// router design (optimal-amount liquidity provisioning, multi-hop swaps,
/// ETH pairs via WETH, deadline + slippage protection on every call).
/// Written from the design; NOT independently audited — public trading
/// stays gated on independent review per the owner's directive (README.md).
contract RtbnxhRouter {
    using SafeERC20 for IERC20;

    address public immutable factory;
    address public immutable WETH;

    modifier ensure(uint256 deadline) {
        require(deadline >= block.timestamp, "RTBNXH Router: expired");
        _;
    }

    constructor(address factory_, address WETH_) {
        require(factory_ != address(0), "RTBNXH Router: factory is zero address");
        require(WETH_ != address(0), "RTBNXH Router: WETH is zero address");
        factory = factory_;
        WETH = WETH_;
    }

    /// @notice Only the WETH contract may send ETH here (withdraw refunds).
    receive() external payable {
        require(msg.sender == WETH, "RTBNXH Router: ETH accepted from WETH only");
    }

    // ------------------------------------------------------------------
    // Liquidity
    // ------------------------------------------------------------------

    function _addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin
    ) internal returns (uint256 amountA, uint256 amountB) {
        if (IRtbnxhFactory(factory).getPair(tokenA, tokenB) == address(0)) {
            IRtbnxhFactory(factory).createPair(tokenA, tokenB);
        }
        (uint256 reserveA, uint256 reserveB) = RtbnxhLibrary.getReserves(factory, tokenA, tokenB);
        if (reserveA == 0 && reserveB == 0) {
            (amountA, amountB) = (amountADesired, amountBDesired);
        } else {
            uint256 amountBOptimal = RtbnxhLibrary.quote(amountADesired, reserveA, reserveB);
            if (amountBOptimal <= amountBDesired) {
                require(amountBOptimal >= amountBMin, "RTBNXH Router: insufficient B amount");
                (amountA, amountB) = (amountADesired, amountBOptimal);
            } else {
                uint256 amountAOptimal = RtbnxhLibrary.quote(amountBDesired, reserveB, reserveA);
                assert(amountAOptimal <= amountADesired);
                require(amountAOptimal >= amountAMin, "RTBNXH Router: insufficient A amount");
                (amountA, amountB) = (amountAOptimal, amountBDesired);
            }
        }
    }

    function addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256 amountA, uint256 amountB, uint256 liquidity) {
        (amountA, amountB) = _addLiquidity(
            tokenA,
            tokenB,
            amountADesired,
            amountBDesired,
            amountAMin,
            amountBMin
        );
        address pair = RtbnxhLibrary.pairFor(factory, tokenA, tokenB);
        IERC20(tokenA).safeTransferFrom(msg.sender, pair, amountA);
        IERC20(tokenB).safeTransferFrom(msg.sender, pair, amountB);
        liquidity = IRtbnxhPair(pair).mint(to);
    }

    function addLiquidityETH(
        address token,
        uint256 amountTokenDesired,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    )
        external
        payable
        ensure(deadline)
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)
    {
        (amountToken, amountETH) = _addLiquidity(
            token,
            WETH,
            amountTokenDesired,
            msg.value,
            amountTokenMin,
            amountETHMin
        );
        address pair = RtbnxhLibrary.pairFor(factory, token, WETH);
        IERC20(token).safeTransferFrom(msg.sender, pair, amountToken);
        IWETH(WETH).deposit{value: amountETH}();
        require(IERC20(WETH).transfer(pair, amountETH), "RTBNXH Router: WETH transfer failed");
        liquidity = IRtbnxhPair(pair).mint(to);
        // Refund the difference if the optimal ETH amount was below msg.value.
        if (msg.value > amountETH) {
            (bool ok, ) = msg.sender.call{value: msg.value - amountETH}("");
            require(ok, "RTBNXH Router: ETH refund failed");
        }
    }

    function removeLiquidity(
        address tokenA,
        address tokenB,
        uint256 liquidity,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) public ensure(deadline) returns (uint256 amountA, uint256 amountB) {
        address pair = RtbnxhLibrary.pairFor(factory, tokenA, tokenB);
        // Pull the LP tokens into the pair, then burn them there.
        IERC20(pair).safeTransferFrom(msg.sender, pair, liquidity);
        (uint256 amount0, uint256 amount1) = IRtbnxhPair(pair).burn(to);
        (address token0, ) = RtbnxhLibrary.sortTokens(tokenA, tokenB);
        (amountA, amountB) = tokenA == token0 ? (amount0, amount1) : (amount1, amount0);
        require(amountA >= amountAMin, "RTBNXH Router: insufficient A amount");
        require(amountB >= amountBMin, "RTBNXH Router: insufficient B amount");
    }

    function removeLiquidityETH(
        address token,
        uint256 liquidity,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256 amountToken, uint256 amountETH) {
        (amountToken, amountETH) = removeLiquidity(
            token,
            WETH,
            liquidity,
            amountTokenMin,
            amountETHMin,
            address(this),
            deadline
        );
        IERC20(token).safeTransfer(to, amountToken);
        IWETH(WETH).withdraw(amountETH);
        (bool ok, ) = to.call{value: amountETH}("");
        require(ok, "RTBNXH Router: ETH transfer failed");
    }

    // ------------------------------------------------------------------
    // Swaps
    // ------------------------------------------------------------------

    /// @notice Executes the hops of a swap along `path`; the input must
    /// already be in the first pair (the public functions arrange that).
    function _swap(uint256[] memory amounts, address[] memory path, address to) internal {
        for (uint256 i = 0; i < path.length - 1; i++) {
            (address input, address output) = (path[i], path[i + 1]);
            (address token0, ) = RtbnxhLibrary.sortTokens(input, output);
            uint256 amountOut = amounts[i + 1];
            (uint256 amount0Out, uint256 amount1Out) = input == token0
                ? (uint256(0), amountOut)
                : (amountOut, uint256(0));
            address destination = i < path.length - 2
                ? RtbnxhLibrary.pairFor(factory, output, path[i + 2])
                : to;
            IRtbnxhPair(RtbnxhLibrary.pairFor(factory, input, output)).swap(
                amount0Out,
                amount1Out,
                destination,
                new bytes(0)
            );
        }
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        amounts = RtbnxhLibrary.getAmountsOut(factory, amountIn, path);
        require(
            amounts[amounts.length - 1] >= amountOutMin,
            "RTBNXH Router: insufficient output amount"
        );
        address firstPair = RtbnxhLibrary.pairFor(factory, path[0], path[1]);
        IERC20(path[0]).safeTransferFrom(msg.sender, firstPair, amounts[0]);
        _swap(amounts, path, to);
    }

    function swapTokensForExactTokens(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        amounts = RtbnxhLibrary.getAmountsIn(factory, amountOut, path);
        require(amounts[0] <= amountInMax, "RTBNXH Router: excessive input amount");
        address firstPair = RtbnxhLibrary.pairFor(factory, path[0], path[1]);
        IERC20(path[0]).safeTransferFrom(msg.sender, firstPair, amounts[0]);
        _swap(amounts, path, to);
    }

    function swapExactETHForTokens(
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external payable ensure(deadline) returns (uint256[] memory amounts) {
        require(path[0] == WETH, "RTBNXH Router: invalid path");
        amounts = RtbnxhLibrary.getAmountsOut(factory, msg.value, path);
        require(
            amounts[amounts.length - 1] >= amountOutMin,
            "RTBNXH Router: insufficient output amount"
        );
        IWETH(WETH).deposit{value: amounts[0]}();
        address firstPair = RtbnxhLibrary.pairFor(factory, path[0], path[1]);
        require(IERC20(WETH).transfer(firstPair, amounts[0]), "RTBNXH Router: WETH transfer failed");
        _swap(amounts, path, to);
    }

    function swapTokensForExactETH(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        require(path[path.length - 1] == WETH, "RTBNXH Router: invalid path");
        amounts = RtbnxhLibrary.getAmountsIn(factory, amountOut, path);
        require(amounts[0] <= amountInMax, "RTBNXH Router: excessive input amount");
        address firstPair = RtbnxhLibrary.pairFor(factory, path[0], path[1]);
        IERC20(path[0]).safeTransferFrom(msg.sender, firstPair, amounts[0]);
        _swap(amounts, path, address(this));
        IWETH(WETH).withdraw(amounts[amounts.length - 1]);
        (bool ok, ) = to.call{value: amounts[amounts.length - 1]}("");
        require(ok, "RTBNXH Router: ETH transfer failed");
    }

    function swapExactTokensForETH(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        require(path[path.length - 1] == WETH, "RTBNXH Router: invalid path");
        amounts = RtbnxhLibrary.getAmountsOut(factory, amountIn, path);
        require(
            amounts[amounts.length - 1] >= amountOutMin,
            "RTBNXH Router: insufficient output amount"
        );
        address firstPair = RtbnxhLibrary.pairFor(factory, path[0], path[1]);
        IERC20(path[0]).safeTransferFrom(msg.sender, firstPair, amounts[0]);
        _swap(amounts, path, address(this));
        IWETH(WETH).withdraw(amounts[amounts.length - 1]);
        (bool ok, ) = to.call{value: amounts[amounts.length - 1]}("");
        require(ok, "RTBNXH Router: ETH transfer failed");
    }

    // ------------------------------------------------------------------
    // Pricing views (delegated to the library)
    // ------------------------------------------------------------------

    function quote(uint256 amountA, uint256 reserveA, uint256 reserveB)
        external
        pure
        returns (uint256 amountB)
    {
        return RtbnxhLibrary.quote(amountA, reserveA, reserveB);
    }

    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut)
        external
        pure
        returns (uint256 amountOut)
    {
        return RtbnxhLibrary.getAmountOut(amountIn, reserveIn, reserveOut);
    }

    function getAmountIn(uint256 amountOut, uint256 reserveIn, uint256 reserveOut)
        external
        pure
        returns (uint256 amountIn)
    {
        return RtbnxhLibrary.getAmountIn(amountOut, reserveIn, reserveOut);
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path)
        external
        view
        returns (uint256[] memory amounts)
    {
        return RtbnxhLibrary.getAmountsOut(factory, amountIn, path);
    }

    function getAmountsIn(uint256 amountOut, address[] calldata path)
        external
        view
        returns (uint256[] memory amounts)
    {
        return RtbnxhLibrary.getAmountsIn(factory, amountOut, path);
    }
}
