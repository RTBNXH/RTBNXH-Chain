'use strict';
/**
 * Shared configuration for the examples.
 *
 * RPC_URL defaults to the local devnet (repo/chain/devnet, chain ID 31337 —
 * a PLACEHOLDER, not a registered chain ID). Point it at a real RTBNXH
 * network when one exists; never invent one.
 *
 * The two keys below are Hardhat's built-in deterministic dev accounts.
 * They are PUBLICLY KNOWN (the famous "test test … junk" mnemonic) and
 * must be treated as compromised: DEV-ONLY, never fund them with real
 * assets, never use them on any network with real value.
 */
module.exports = {
  RPC_URL: process.env.RPC_URL || 'http://127.0.0.1:8545',
  ACCOUNT_0: {
    address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
    privateKey: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', // DEV-ONLY, publicly known
  },
  ACCOUNT_1: {
    address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    privateKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', // DEV-ONLY, publicly known
  },
  // Receive-only addresses (Hardhat dev accounts #2 and #3) used as the
  // market treasury / royalty recipient in example 05.
  ACCOUNT_2_ADDRESS: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  ACCOUNT_3_ADDRESS: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
};
