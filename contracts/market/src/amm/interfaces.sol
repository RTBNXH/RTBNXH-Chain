// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

interface IRtbnxhFactory {
    event PairCreated(address indexed token0, address indexed token1, address pair, uint256 pairCount);

    function feeTo() external view returns (address);

    function feeToSetter() external view returns (address);

    function getPair(address tokenA, address tokenB) external view returns (address pair);

    function allPairs(uint256 index) external view returns (address pair);

    function allPairsLength() external view returns (uint256);

    function createPair(address tokenA, address tokenB) external returns (address pair);

    function setFeeTo(address) external;

    function setFeeToSetter(address) external;
}

interface IRtbnxhPair {
    function factory() external view returns (address);

    function token0() external view returns (address);

    function token1() external view returns (address);

    function getReserves()
        external
        view
        returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast);

    function price0CumulativeLast() external view returns (uint256);

    function price1CumulativeLast() external view returns (uint256);

    function kLast() external view returns (uint256);

    function mint(address to) external returns (uint256 liquidity);

    function burn(address to) external returns (uint256 amount0, uint256 amount1);

    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;

    function skim(address to) external;

    function sync() external;

    function initialize(address, address) external;
}

/// @notice Optional flash-swap callback. A swap recipient that is a contract
/// and receives non-empty `data` must implement this and repay the pair
/// before the call returns, or the swap's invariant check reverts it.
interface IRtbnxhCallee {
    function rtbnxhCall(address sender, uint256 amount0, uint256 amount1, bytes calldata data) external;
}

interface IWETH {
    function deposit() external payable;

    function withdraw(uint256) external;

    function transfer(address to, uint256 value) external returns (bool);
}
