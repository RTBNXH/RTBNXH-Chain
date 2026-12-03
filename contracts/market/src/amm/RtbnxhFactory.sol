// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {RtbnxhPair} from "./RtbnxhPair.sol";
import {IRtbnxhFactory} from "./interfaces.sol";

/// @title RtbnxhFactory — creates and registers RtbnxhPair pools.
/// @notice Part of the RTBNXH AMM: a clean implementation of the Uniswap V2
/// design (constant product, 0.3% swap fee, CREATE2 pair addresses), written
/// from the design, not copied from Uniswap source. NOT independently
/// audited — see README.md for the launch gating.
contract RtbnxhFactory is IRtbnxhFactory {
    address public feeTo;
    address public feeToSetter;

    mapping(address => mapping(address => address)) public getPair;
    address[] public allPairs;

    constructor(address feeToSetter_) {
        require(feeToSetter_ != address(0), "RTBNXH Factory: feeToSetter is zero address");
        feeToSetter = feeToSetter_;
    }

    function allPairsLength() external view returns (uint256) {
        return allPairs.length;
    }

    function createPair(address tokenA, address tokenB) external returns (address pair) {
        require(tokenA != tokenB, "RTBNXH Factory: identical addresses");
        (address token0, address token1) = tokenA < tokenB
            ? (tokenA, tokenB)
            : (tokenB, tokenA);
        require(token0 != address(0), "RTBNXH Factory: zero address");
        require(getPair[token0][token1] == address(0), "RTBNXH Factory: pair exists");

        bytes32 salt = keccak256(abi.encodePacked(token0, token1));
        pair = address(new RtbnxhPair{salt: salt}());
        RtbnxhPair(pair).initialize(token0, token1);

        getPair[token0][token1] = pair;
        getPair[token1][token0] = pair;
        allPairs.push(pair);
        emit PairCreated(token0, token1, pair, allPairs.length);
    }

    function setFeeTo(address feeTo_) external {
        require(msg.sender == feeToSetter, "RTBNXH Factory: caller is not the feeToSetter");
        feeTo = feeTo_;
    }

    function setFeeToSetter(address feeToSetter_) external {
        require(msg.sender == feeToSetter, "RTBNXH Factory: caller is not the feeToSetter");
        require(feeToSetter_ != address(0), "RTBNXH Factory: feeToSetter is zero address");
        feeToSetter = feeToSetter_;
    }
}
