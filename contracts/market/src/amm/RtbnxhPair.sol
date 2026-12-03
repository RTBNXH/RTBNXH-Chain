// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {IRtbnxhFactory, IRtbnxhPair, IRtbnxhCallee} from "./interfaces.sol";
import {RtbnxhMath} from "./RtbnxhMath.sol";
import {UQ112x112} from "./UQ112x112.sol";

/// @title RtbnxhPair — constant-product (x * y = k) pool and its LP token.
/// @notice A clean implementation of the Uniswap V2 pair design, written
/// from the design: 0.3% swap fee retained in the pool, LP tokens are this
/// contract (an ERC-20), cumulative-price accumulators provide TWAP oracle
/// hooks, and flash swaps are supported through the rtbnxhCall callback.
///
/// This implementation has NOT been independently audited. Public trading
/// stays gated on independent review per the owner's directive (README.md).
///
/// Deliberate deviations from the historical V2 reference, both documented
/// here rather than hidden:
/// 1. MINIMUM_LIQUIDITY is locked to the burn address 0x...dEaD instead of
///    address(0), because OpenZeppelin's ERC20 (used here for the LP token)
///    refuses to mint to the zero address. The economic effect is identical:
///    those units can never move again.
/// 2. Token movements use SafeERC20, so non-standard ERC-20s that return
///    false instead of reverting are handled safely.
contract RtbnxhPair is ERC20, IRtbnxhPair {
    using SafeERC20 for IERC20;

    /// @notice LP units permanently locked at first mint (anti-dust guard).
    uint256 public constant MINIMUM_LIQUIDITY = 10 ** 3;

    /// @notice Where MINIMUM_LIQUIDITY is locked (see deviation note above).
    address public constant LOCK_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    address public factory;
    address public token0;
    address public token1;

    uint112 private reserve0;
    uint112 private reserve1;
    uint32 private blockTimestampLast;

    uint256 public price0CumulativeLast;
    uint256 public price1CumulativeLast;
    /// @notice Reserve product after the most recent liquidity event; used
    /// only by the optional protocol-fee calculation.
    uint256 public kLast;

    uint256 private unlocked = 1;

    modifier lock() {
        require(unlocked == 1, "RTBNXH Pair: locked");
        unlocked = 0;
        _;
        unlocked = 1;
    }

    event Mint(address indexed sender, uint256 amount0, uint256 amount1);
    event Burn(
        address indexed sender,
        uint256 amount0,
        uint256 amount1,
        address indexed to
    );
    event Swap(
        address indexed sender,
        uint256 amount0In,
        uint256 amount1In,
        uint256 amount0Out,
        uint256 amount1Out,
        address indexed to
    );
    event Sync(uint112 reserve0, uint112 reserve1);

    constructor() ERC20("RTBNXH LP", "RTBNXH-LP") {
        factory = msg.sender;
    }

    /// @notice Called once by the factory immediately after deployment.
    function initialize(address token0_, address token1_) external {
        require(msg.sender == factory, "RTBNXH Pair: caller is not the factory");
        require(token0 == address(0) && token1 == address(0), "RTBNXH Pair: already initialized");
        token0 = token0_;
        token1 = token1_;
    }

    function getReserves()
        public
        view
        returns (uint112 reserve0_, uint112 reserve1_, uint32 blockTimestampLast_)
    {
        reserve0_ = reserve0;
        reserve1_ = reserve1;
        blockTimestampLast_ = blockTimestampLast;
    }

    /// @notice Updates reserves and the cumulative price accumulators.
    function _update(uint256 balance0, uint256 balance1, uint112 reserve0_, uint112 reserve1_) private {
        require(balance0 <= type(uint112).max && balance1 <= type(uint112).max, "RTBNXH Pair: overflow");
        uint32 blockTimestamp = uint32(block.timestamp % 2 ** 32);
        uint32 timeElapsed = blockTimestamp - blockTimestampLast; // overflow is intended
        if (timeElapsed > 0 && reserve0_ != 0 && reserve1_ != 0) {
            // * never overflows: reserve values are capped at uint112 and
            // the accumulator wraps by design (standard TWAP arithmetic).
            unchecked {
                price0CumulativeLast +=
                    uint256(UQ112x112.uqdiv(UQ112x112.encode(reserve1_), reserve0_)) *
                    timeElapsed;
                price1CumulativeLast +=
                    uint256(UQ112x112.uqdiv(UQ112x112.encode(reserve0_), reserve1_)) *
                    timeElapsed;
            }
        }
        reserve0 = uint112(balance0);
        reserve1 = uint112(balance1);
        blockTimestampLast = blockTimestamp;
        emit Sync(reserve0, reserve1);
    }

    /// @notice If the factory's feeTo is set, mints LP worth 1/6 of the
    /// growth in sqrt(k) since kLast to feeTo (the V2 protocol-fee design).
    /// Returns whether the fee is on, so callers know to refresh kLast.
    function _mintFee(uint112 reserve0_, uint112 reserve1_) private returns (bool feeOn) {
        address feeTo = IRtbnxhFactory(factory).feeTo();
        feeOn = feeTo != address(0);
        uint256 kLast_ = kLast;
        if (feeOn) {
            if (kLast_ != 0) {
                uint256 rootK = RtbnxhMath.sqrt(uint256(reserve0_) * reserve1_);
                uint256 rootKLast = RtbnxhMath.sqrt(kLast_);
                if (rootK > rootKLast) {
                    uint256 numerator = totalSupply() * (rootK - rootKLast);
                    uint256 denominator = rootK * 5 + rootKLast;
                    uint256 liquidity = numerator / denominator;
                    if (liquidity > 0) _mint(feeTo, liquidity);
                }
            }
        } else if (kLast_ != 0) {
            kLast = 0;
        }
    }

    /// @notice Mint LP tokens for tokens already transferred into the pair.
    function mint(address to) external lock returns (uint256 liquidity) {
        (uint112 reserve0_, uint112 reserve1_, ) = getReserves();
        uint256 balance0 = IERC20(token0).balanceOf(address(this));
        uint256 balance1 = IERC20(token1).balanceOf(address(this));
        uint256 amount0 = balance0 - reserve0_;
        uint256 amount1 = balance1 - reserve1_;

        bool feeOn = _mintFee(reserve0_, reserve1_);
        uint256 supply = totalSupply();
        if (supply == 0) {
            liquidity = RtbnxhMath.sqrt(amount0 * amount1) - MINIMUM_LIQUIDITY;
            _mint(LOCK_ADDRESS, MINIMUM_LIQUIDITY); // permanently locked
        } else {
            liquidity = RtbnxhMath.min(
                (amount0 * supply) / reserve0_,
                (amount1 * supply) / reserve1_
            );
        }
        require(liquidity > 0, "RTBNXH Pair: insufficient liquidity minted");
        _mint(to, liquidity);

        _update(balance0, balance1, reserve0_, reserve1_);
        if (feeOn) kLast = uint256(reserve0) * reserve1;
        emit Mint(msg.sender, amount0, amount1);
    }

    /// @notice Burn LP tokens held by the pair itself; sends the pro-rata
    /// share of both reserves to `to`.
    function burn(address to) external lock returns (uint256 amount0, uint256 amount1) {
        (uint112 reserve0_, uint112 reserve1_, ) = getReserves();
        address token0_ = token0;
        address token1_ = token1;
        uint256 balance0 = IERC20(token0_).balanceOf(address(this));
        uint256 balance1 = IERC20(token1_).balanceOf(address(this));
        uint256 liquidity = balanceOf(address(this));

        bool feeOn = _mintFee(reserve0_, reserve1_);
        uint256 supply = totalSupply();
        amount0 = (liquidity * balance0) / supply;
        amount1 = (liquidity * balance1) / supply;
        require(amount0 > 0 && amount1 > 0, "RTBNXH Pair: insufficient liquidity burned");
        _burn(address(this), liquidity);
        IERC20(token0_).safeTransfer(to, amount0);
        IERC20(token1_).safeTransfer(to, amount1);
        balance0 = IERC20(token0_).balanceOf(address(this));
        balance1 = IERC20(token1_).balanceOf(address(this));

        _update(balance0, balance1, reserve0_, reserve1_);
        if (feeOn) kLast = uint256(reserve0) * reserve1;
        emit Burn(msg.sender, amount0, amount1, to);
    }

    /// @notice Swap: send the requested outputs to `to`, then require that
    /// the fee-adjusted balances still satisfy the constant-product
    /// invariant. If `data` is non-empty, `to` is first called back
    /// (flash swap) and must repay before this function returns.
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external lock {
        require(amount0Out > 0 || amount1Out > 0, "RTBNXH Pair: insufficient output amount");
        (uint112 reserve0_, uint112 reserve1_, ) = getReserves();
        require(amount0Out < reserve0_ && amount1Out < reserve1_, "RTBNXH Pair: insufficient liquidity");

        uint256 balance0;
        uint256 balance1;
        {
            // scope to avoid stack-too-deep
            address token0_ = token0;
            address token1_ = token1;
            require(to != token0_ && to != token1_, "RTBNXH Pair: invalid recipient");
            if (amount0Out > 0) IERC20(token0_).safeTransfer(to, amount0Out);
            if (amount1Out > 0) IERC20(token1_).safeTransfer(to, amount1Out);
            if (data.length > 0) {
                IRtbnxhCallee(to).rtbnxhCall(msg.sender, amount0Out, amount1Out, data);
            }
            balance0 = IERC20(token0_).balanceOf(address(this));
            balance1 = IERC20(token1_).balanceOf(address(this));
        }
        uint256 amount0In = balance0 > reserve0_ - amount0Out
            ? balance0 - (reserve0_ - amount0Out)
            : 0;
        uint256 amount1In = balance1 > reserve1_ - amount1Out
            ? balance1 - (reserve1_ - amount1Out)
            : 0;
        require(amount0In > 0 || amount1In > 0, "RTBNXH Pair: insufficient input amount");
        {
            // 0.3% fee: adjusted balance = balance * 1000 - input * 3.
            // The adjusted product must be >= the old reserve product * 1000^2,
            // i.e. k may never decrease as a result of a swap.
            uint256 balance0Adjusted = balance0 * 1000 - amount0In * 3;
            uint256 balance1Adjusted = balance1 * 1000 - amount1In * 3;
            require(
                balance0Adjusted * balance1Adjusted >=
                    uint256(reserve0_) * reserve1_ * (1000 ** 2),
                "RTBNXH Pair: invariant K violated"
            );
        }

        _update(balance0, balance1, reserve0_, reserve1_);
        emit Swap(msg.sender, amount0In, amount1In, amount0Out, amount1Out, to);
    }

    /// @notice Force balances to match reserves by sending any excess to `to`.
    function skim(address to) external lock {
        address token0_ = token0;
        address token1_ = token1;
        IERC20(token0_).safeTransfer(
            to,
            IERC20(token0_).balanceOf(address(this)) - reserve0
        );
        IERC20(token1_).safeTransfer(
            to,
            IERC20(token1_).balanceOf(address(this)) - reserve1
        );
    }

    /// @notice Force reserves to match current balances.
    function sync() external lock {
        _update(
            IERC20(token0).balanceOf(address(this)),
            IERC20(token1).balanceOf(address(this)),
            reserve0,
            reserve1
        );
    }
}
