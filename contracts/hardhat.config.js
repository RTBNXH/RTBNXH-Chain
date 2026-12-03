require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  // Local networks ONLY. No live networks, no keys, no spending.
  networks: {
    hardhat: {},
    // The local RTBNXH-parameter devnet in ../chain/devnet (start it with
    // `cd ../chain/devnet && npm run node`). Chain ID 31337 is Hardhat's
    // local PLACEHOLDER — the final chain ID for RTBNXH is an owner decision
    // and is NOT registered. scripts/deploy.js refuses any other chain ID.
    rtbnxhLocal: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
  },
};
