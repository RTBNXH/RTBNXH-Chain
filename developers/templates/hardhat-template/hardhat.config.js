// RTBNXH Hardhat template.
// The chain ID is NOT final: 31337 is the local devnet's labeled
// placeholder. Use YOUR_CHAIN_ID / YOUR_RPC_URL for a real network when
// one exists — never invent a production chain ID.
require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: "0.8.28",
  networks: {
    hardhat: { chainId: 31337 },
    rtbnxhLocal: {
      url: process.env.RPC_URL || "http://127.0.0.1:8545",
      chainId: 31337, // LOCAL PLACEHOLDER — see header
    },
  },
};
