// RTBNXH — LOCAL DEVELOPMENT NETWORK ONLY.
//
// What this is:
//   A plain EVM node (Hardhat Network) configured with RTBNXH-shaped
//   parameters so the inscription indexer, the platform site, and the
//   token contracts can be developed and integration-tested locally.
//
// What this is NOT:
//   - It is NOT an Arbitrum Nitro node. The real RTBNXH is an
//     Arbitrum Orbit deployment (see ../ARCHITECTURE-EVALUATION.md).
//     Arbitrum's nitro-testnode requires Docker, which is not available
//     in this environment, so this Hardhat node is the honest local
//     stand-in for application-layer development.
//   - It has NO settlement, NO sequencer trust model, NO fraud proofs.
//     Nothing developed against it proves anything about rollup security.
//
// RTBNXH parameters reflected here:
//   - chainId 31337: Hardhat's standard local-only chain ID, used as a
//     PLACEHOLDER. The production/testnet chain IDs are an
//     OWNER_DECISION and are NOT registered. Never point a real wallet
//     holding funds at chain ID 31337 configs from this folder.
//   - Block gas limit 30,000,000: a single transaction carrying the
//     protocol's maximum inscription payload (65,536 bytes of calldata,
//     spec RTBNXH-INSCRIPTION-PROTOCOL-v1.md MAX_PAYLOAD_BYTES) has an
//     EIP-7623 gas floor of 2,642,440 on Prague-rules EVMs, so it fits
//     comfortably in one block. Verified by scripts/probe.py.
//     (Note: real Nitro/ArbOS prices calldata by L1 posting cost, not by
//     the L1 EIP-7623 floor — the devnet number is a local-dev fact,
//     not a mainnet fee prediction.)
//   - The 65 KB inscription cap is a PROTOCOL rule enforced by the
//     indexer/platform (calldata content rules), not an EVM parameter —
//     no node config can or should enforce it.
//
// Accounts: Hardhat's built-in deterministic dev accounts are used.
// They are publicly known (the famous "test test test ... junk" mnemonic)
// and MUST be treated as compromised. DEV-ONLY. Never fund them.

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  networks: {
    hardhat: {
      chainId: 31337, // LOCAL PLACEHOLDER — production chain ID is OWNER_DECISION
      allowUnlimitedContractSize: true, // local dev convenience only
      gas: 30000000,
      blockGasLimit: 30000000,
      // London/basefee defaults are fine for app-layer development.
    },
    // How the indexer and platform should address the local node:
    rtbnxhLocal: {
      url: "http://127.0.0.1:8545",
      chainId: 31337, // LOCAL PLACEHOLDER — see header
    },
  },
};
