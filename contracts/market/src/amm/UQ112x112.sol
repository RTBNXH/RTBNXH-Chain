// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

/// @notice UQ112.112 fixed-point encoding, used for the pair's cumulative
/// price accumulators (the TWAP oracle hooks). 112 bits of fraction leave
/// room for a uint224 product without overflow in the encoders below.
library UQ112x112 {
    uint224 internal constant Q112 = 2 ** 112;

    /// @notice Encodes a uint112 as a UQ112.112.
    function encode(uint112 y) internal pure returns (uint224 z) {
        z = uint224(y) * Q112;
    }

    /// @notice Divides a UQ112.112 by a uint112, returning a UQ112.112.
    function uqdiv(uint224 x, uint112 y) internal pure returns (uint224 z) {
        z = x / uint224(y);
    }
}
