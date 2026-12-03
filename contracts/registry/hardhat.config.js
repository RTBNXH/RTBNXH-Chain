require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.28",
    // Mirrors ../market: optimizer on, viaIR on (struct-heavy returns stay
    // clear of the legacy codegen stack limit).
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true },
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  networks: {
    // In-process test chain (hardhat test).
    hardhat: {},
    // LOCAL SIMULATION ONLY: the Anvil instance from
    // chain/local-activation (chain ID 31337, a placeholder). The account
    // below is Anvil/Hardhat account #1 — a PUBLICLY KNOWN dev key from a
    // published test mnemonic. DEV-ONLY: never fund it, never use it on
    // any network with real value. It is used here because it is the
    // creator of the local activation inscription (ACTIVATION-REPORT §3f),
    // so the registry's creator-attribution checks can be exercised
    // against the real inscription.
    anvil8547: {
      url: "http://127.0.0.1:8547",
      chainId: 31337,
      accounts: [
        "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", // DEV-ONLY, publicly known
      ],
    },
  },
};
