// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title VestingVault — cliff + linear vesting lock for one RTBNXH bucket
/// @notice Holds one allocation bucket and releases it to a fixed beneficiary
///         on a fixed schedule: NOTHING before the cliff, then linear release
///         until the vesting end, then everything.
///
/// @dev HARD GUARANTEES (the whole point of this contract):
///        * The beneficiary, owner, token, and schedule are immutable.
///        * There is NO withdrawal, sweep, pause, redirect, or acceleration
///          function — for anyone, including the owner. The owner (a multisig)
///          is recorded for governance/oversight only and has zero power over
///          the funds. The only way tokens leave is `release()`, which pays
///          exactly `releasable()` and always pays the beneficiary.
///        * `release()` is permissionless: anyone may call it, but the tokens
///          can only ever go to the beneficiary.
///        * If extra tokens are ever sent to this vault, they vest on the
///          same schedule (total tracked = current balance + already
///          released). Nothing can be pulled out ahead of the schedule.
///
///      Schedule shape per bucket is set at deployment, e.g.:
///        Founder:  cliff 12 months, then 36-month linear.
///        Treasury: long cliff (e.g. 24 months), then 60-month linear —
///                  same contract, different parameters (see deploy script).
contract VestingVault {
    using SafeERC20 for IERC20;

    /// @notice The token held by this vault (RTBNXH).
    IERC20 public immutable token;
    /// @notice The only address that can ever receive released tokens.
    address public immutable beneficiary;
    /// @notice Oversight multisig. Recorded for governance; CANNOT withdraw,
    ///         redirect, or accelerate anything (see contract docs).
    address public immutable owner;
    /// @notice Vesting anchor timestamp (genesis time).
    uint64 public immutable start;
    /// @notice start + cliffDuration. Nothing vests before this instant.
    uint64 public immutable cliffEnd;
    /// @notice cliffEnd + linearDuration. Everything is vested at/after this.
    uint64 public immutable vestingEnd;

    uint256 private _released;

    event TokensReleased(address indexed beneficiary, uint256 amount);

    error ZeroAddress();
    error NothingReleasable();

    /// @param token_          RTBNXH token contract
    /// @param beneficiary_    sole recipient of released tokens
    /// @param owner_          oversight multisig (no fund powers)
    /// @param start_          vesting anchor timestamp
    /// @param cliffDuration_  seconds from start until the cliff ends
    /// @param linearDuration_ seconds of linear vesting after the cliff
    ///                        (0 = everything unlocks exactly at the cliff)
    constructor(
        IERC20 token_,
        address beneficiary_,
        address owner_,
        uint64 start_,
        uint64 cliffDuration_,
        uint64 linearDuration_
    ) {
        if (address(token_) == address(0) || beneficiary_ == address(0) || owner_ == address(0)) {
            revert ZeroAddress();
        }
        token = token_;
        beneficiary = beneficiary_;
        owner = owner_;
        start = start_;
        cliffEnd = start_ + cliffDuration_;
        vestingEnd = cliffEnd + linearDuration_;
    }

    /// @notice Total tokens that have ever been allocated to this vault
    ///         (still-held balance + already released).
    function totalAllocated() public view returns (uint256) {
        return token.balanceOf(address(this)) + _released;
    }

    /// @notice Total amount released to the beneficiary so far.
    function released() public view returns (uint256) {
        return _released;
    }

    /// @notice Amount vested (cumulative) at a given timestamp.
    ///         0 before the cliff; linear between cliffEnd and vestingEnd;
    ///         the full allocation at/after vestingEnd.
    function vestedAmount(uint64 timestamp) public view returns (uint256) {
        if (timestamp < cliffEnd) {
            return 0;
        }
        uint256 total = totalAllocated();
        if (timestamp >= vestingEnd) {
            return total;
        }
        // cliffEnd <= timestamp < vestingEnd, so vestingEnd > cliffEnd here
        // and the divisor is non-zero even when linearDuration was set to 0
        // (in that case vestingEnd == cliffEnd and this branch is unreachable).
        return (total * (timestamp - cliffEnd)) / (vestingEnd - cliffEnd);
    }

    /// @notice Amount that can be released right now.
    function releasable() public view returns (uint256) {
        return vestedAmount(uint64(block.timestamp)) - _released;
    }

    /// @notice Release everything currently vested to the beneficiary.
    ///         Callable by anyone; funds can only go to the beneficiary.
    function release() external {
        uint256 amount = releasable();
        if (amount == 0) {
            revert NothingReleasable();
        }
        _released += amount;
        emit TokensReleased(beneficiary, amount);
        token.safeTransfer(beneficiary, amount);
    }
}
