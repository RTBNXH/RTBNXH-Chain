// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title WETH — minimal wrapped-ether used by the RTBNXH AMM router.
/// @notice A small original implementation of the canonical wrap/unwrap
/// design: ETH deposited is minted 1:1 as an ERC-20; burning the ERC-20
/// returns the ETH. Only what the router needs — nothing more.
contract WETH is ERC20 {
    event Deposit(address indexed account, uint256 amount);
    event Withdrawal(address indexed account, uint256 amount);

    constructor() ERC20("Wrapped Ether", "WETH") {}

    receive() external payable {
        deposit();
    }

    function deposit() public payable {
        _mint(msg.sender, msg.value);
        emit Deposit(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) public {
        _burn(msg.sender, amount);
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "RTBNXH WETH: ETH transfer failed");
        emit Withdrawal(msg.sender, amount);
    }
}
