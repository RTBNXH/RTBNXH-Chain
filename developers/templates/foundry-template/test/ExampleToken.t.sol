// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {ExampleToken} from "../src/ExampleToken.sol";

/// @notice Template tests with NO forge-std dependency: plain functions
///         that revert on failure. `forge test` runs every `test*`
///         function; a revert is a failure. (The main RTBNXH contracts
///         use the full forge-std suite — see contracts/test-foundry/.)
contract ExampleTokenTest {
    ExampleToken internal token;
    address internal constant BOB = address(0xB0B);

    function setUp() public {
        token = new ExampleToken();
    }

    function testSupplyMintedOnceToDeployer() public view {
        require(token.totalSupply() == 1_000_000 ether, "total supply");
        require(token.balanceOf(address(this)) == 1_000_000 ether, "deployer balance");
    }

    function testTransferMovesBalance() public {
        require(token.transfer(BOB, 5 ether), "transfer returns true");
        require(token.balanceOf(BOB) == 5 ether, "recipient balance");
        require(token.balanceOf(address(this)) == 1_000_000 ether - 5 ether, "sender balance");
    }

    function testOverspendReverts() public {
        try token.transfer(BOB, 2_000_000 ether) {
            revert("overspend should have reverted");
        } catch {
            // expected: balance too low
        }
    }

    function testApproveAndTransferFrom() public {
        require(token.approve(BOB, 7 ether), "approve returns true");
        require(token.allowance(address(this), BOB) == 7 ether, "allowance set");
        // BOB spends via a low-level prank-free path: this contract is the
        // owner, so simulate the spender call through a helper below.
        Spender spender = new Spender();
        require(token.approve(address(spender), 7 ether), "approve spender");
        spender.spend(token, address(this), BOB, 7 ether);
        require(token.balanceOf(BOB) == 7 ether, "transferFrom moved balance");
    }
}

/// @dev Tiny helper so the test can exercise transferFrom from a second
///      account without forge-std's vm.prank cheatcode.
contract Spender {
    function spend(ExampleToken token, address from, address to, uint256 value) external {
        require(token.transferFrom(from, to, value), "transferFrom returns true");
    }
}
