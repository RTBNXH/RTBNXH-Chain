// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

/// @title ExampleToken — a minimal, dependency-free ERC-20 used by the
///        RTBNXH project templates (identical source in both templates).
/// @notice This is a TEACHING example, not the RTBNXH token. It follows
///         the same discipline as the real RTBNXH governance token
///         (contracts/src/RTBNXH.sol): the whole supply is minted once,
///         in the constructor, and there is deliberately NO mint function,
///         no owner, and no upgrade path.
/// @dev    Note the distinction this ecosystem cares about: an ERC-20
///         contract token (this file) is a different thing from an
///         rtbnxh-20 INSCRIPTION token (protocol spec §9), which is
///         deployed by inscribing JSON bound to an app — no contract at
///         all. See developers/tutorial-first-inscription.md.
contract ExampleToken {
    string public constant name = "Example Token";
    string public constant symbol = "EXM";
    uint8 public constant decimals = 18;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor() {
        totalSupply = 1_000_000 * 10 ** decimals;
        balanceOf[msg.sender] = totalSupply;
        emit Transfer(address(0), msg.sender, totalSupply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "ExampleToken: allowance too low");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), "ExampleToken: transfer to zero address");
        require(balanceOf[from] >= value, "ExampleToken: balance too low");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}
