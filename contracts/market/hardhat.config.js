require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.28",
    // viaIR: the router's liquidity functions exceed the legacy codegen
    // stack limit (stack-too-deep without it). Deviation from ../contracts,
    // which does not need it.
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true },
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  // Local in-process test chain ONLY. No live networks, no keys, no spending.
  networks: {
    hardhat: {},
  },
};
