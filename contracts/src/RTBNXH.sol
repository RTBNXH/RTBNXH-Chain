// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC20Votes} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Votes.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";

/// @title RTBNXH — governance token of RTBNXH (an Arbitrum Orbit chain)
/// @notice RTBNXH is the GOVERNANCE token of RTBNXH, deployed on RTBNXH
///         itself at chain genesis. The chain's native gas
///         currency is ETH — this token is NOT the gas token and plays no
///         role in fee payment. Its job is governance: ERC20Votes
///         delegation and checkpoints back the chain's Governor from block
///         one. The full supply is minted ONCE, in this constructor, into
///         allocation buckets. There is deliberately NO mint function, NO
///         owner, and NO upgrade path: the 21,000,000 cap is enforced by the
///         absence of any code that could raise it.
///
/// @dev GOVERNANCE-TOKEN HYGIENE — this contract is kept a PLAIN ERC-20 on
///      purpose:
///        * exactly 18 decimals;
///        * no transfer fees or taxes;
///        * no rebasing / elastic supply;
///        * no transfer callbacks or hooks that call out to other contracts;
///        * transfers/approvals happen directly on this contract (no proxy).
///      A governance token's balances ARE the input to every vote:
///      fee-on-transfer, rebasing, or hook logic would make voting power
///      diverge from plain balances and corrupt the checkpoint accounting
///      the Governor relies on — so none of it belongs here, ever.
///      ERC20Permit and ERC20Votes are compatible with that discipline:
///      permit is an off-chain signature relayed into a normal approval, and
///      Votes only adds internal balance checkpointing inside `_update` —
///      neither rebases, taxes, nor calls external contracts on transfer.
///      Do NOT add fee-on-transfer, rebasing, blacklists, or hook logic in
///      any future revision.
contract RTBNXH is ERC20, ERC20Permit, ERC20Votes {
    /// @notice Hard max supply: 21,000,000 RTBNXH. Minted in full at genesis.
    uint256 public constant MAX_SUPPLY = 21_000_000 * 10 ** 18;

    // ------------------------------------------------------------------
    // Allocation table (basis points of MAX_SUPPLY; 10_000 bps = 100%)
    // ------------------------------------------------------------------

    /// @notice FOUNDER ALLOCATION — DeWayn's one-line decision.
    ///         100 = 1% (210,000 RTBNXH) · 50 = 0.5% (105,000 RTBNXH).
    ///         Change ONLY this constant and redeploy: ECOSYSTEM_BPS below
    ///         absorbs the difference, so the buckets always sum to exactly
    ///         100% and total supply is always exactly MAX_SUPPLY.
    uint256 public constant FOUNDER_BPS = 100; // <-- THE one-line change (100 = 1%, 50 = 0.5%)

    uint256 public constant TREASURY_BPS = 3_000; // 30% long-term treasury reserve
    uint256 public constant COMMUNITY_BPS = 1_000; // 10% community & airdrops
    uint256 public constant LIQUIDITY_BPS = 1_000; // 10% liquidity
    uint256 public constant GRANTS_BPS = 1_000; // 10% grants & partners

    /// @notice Ecosystem takes the remainder. With FOUNDER_BPS = 100 this is
    ///         3_900 (39%); with FOUNDER_BPS = 50 the freed 0.5% lands here
    ///         and this becomes 3_950 (39.5%). This is the code-level rule
    ///         that routes a reduced founder allocation to Ecosystem.
    uint256 public constant ECOSYSTEM_BPS =
        10_000 - (TREASURY_BPS + COMMUNITY_BPS + LIQUIDITY_BPS + GRANTS_BPS + FOUNDER_BPS);

    /// @param ecosystemVault  VestingVault holding the ecosystem allocation
    /// @param treasuryVault   VestingVault holding the treasury reserve
    /// @param communityVault  VestingVault holding community & airdrops
    /// @param liquidityWallet Liquidity wallet — the ONLY bucket minted to a
    ///                        plain wallet (it must be deployable into pools
    ///                        at launch; every other bucket is locked)
    /// @param grantsVault     VestingVault holding grants & partners
    /// @param founderVault    VestingVault holding the founder allocation
    constructor(
        address ecosystemVault,
        address treasuryVault,
        address communityVault,
        address liquidityWallet,
        address grantsVault,
        address founderVault
    ) ERC20("RTBNXH", "RTBNXH") ERC20Permit("RTBNXH") {
        require(ecosystemVault != address(0), "RTBNXH: ecosystem vault is zero");
        require(treasuryVault != address(0), "RTBNXH: treasury vault is zero");
        require(communityVault != address(0), "RTBNXH: community vault is zero");
        require(liquidityWallet != address(0), "RTBNXH: liquidity wallet is zero");
        require(grantsVault != address(0), "RTBNXH: grants vault is zero");
        require(founderVault != address(0), "RTBNXH: founder vault is zero");

        uint256 treasuryAmt = (MAX_SUPPLY * TREASURY_BPS) / 10_000;
        uint256 communityAmt = (MAX_SUPPLY * COMMUNITY_BPS) / 10_000;
        uint256 liquidityAmt = (MAX_SUPPLY * LIQUIDITY_BPS) / 10_000;
        uint256 grantsAmt = (MAX_SUPPLY * GRANTS_BPS) / 10_000;
        uint256 founderAmt = (MAX_SUPPLY * FOUNDER_BPS) / 10_000;
        // Ecosystem is minted the exact remainder (not its own bps product),
        // so the six buckets sum to MAX_SUPPLY to the last wei under ANY
        // FOUNDER_BPS value, with zero rounding dust left unminted.
        uint256 ecosystemAmt = MAX_SUPPLY - (treasuryAmt + communityAmt + liquidityAmt + grantsAmt + founderAmt);

        _mint(ecosystemVault, ecosystemAmt);
        _mint(treasuryVault, treasuryAmt);
        _mint(communityVault, communityAmt);
        _mint(liquidityWallet, liquidityAmt);
        _mint(grantsVault, grantsAmt);
        _mint(founderVault, founderAmt);

        // Supply is now exactly MAX_SUPPLY and can never change: this
        // contract exposes no mint, no burn-by-admin, and no owner.
    }

    // ------------------------------------------------------------------
    // OpenZeppelin v5 multiple-inheritance plumbing (required overrides)
    // ------------------------------------------------------------------

    function _update(address from, address to, uint256 value) internal override(ERC20, ERC20Votes) {
        super._update(from, to, value);
    }

    function nonces(address owner) public view override(ERC20Permit, Nonces) returns (uint256) {
        return super.nonces(owner);
    }
}
