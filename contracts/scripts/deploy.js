// RTBNXH genesis deployment rehearsal — LOCAL RTBNXH-PARAMETER DEVNET ONLY.
//
//   npm run deploy:local
//     (= hardhat run scripts/deploy.js --network rtbnxhLocal)
//
// The target is the local development node in ../chain/devnet (a Hardhat
// node configured with RTBNXH parameters), serving JSON-RPC at
// http://127.0.0.1:8545 with chain ID 31337. Start it first:
//
//   cd ../chain/devnet && npm run node
//
// Chain ID 31337 is Hardhat's local PLACEHOLDER — it is NOT the final
// chain ID for RTBNXH (an owner decision, not yet registered). This script
// refuses to run against any other chain ID, so it cannot accidentally
// deploy anywhere else.
//
// What is being rehearsed: at the real chain genesis, the RTBNXH
// governance token deploys on RTBNXH itself. The chain's native
// gas currency is ETH; this token is not the gas token and pays no fees.
// The rehearsal uses the devnet's built-in dev accounts — publicly known,
// DEV-ONLY, never funded, never reused outside this local node.
//
// No live network, no real keys, no spending. For a real deployment the
// beneficiary / multisig / liquidity addresses MUST be supplied via env:
//
//   MULTISIG=0x...                oversight multisig (vault owner, all vaults)
//   LIQUIDITY_WALLET=0x...        the only bucket minted to a plain wallet
//   BENEFICIARY_ECOSYSTEM=0x...   BENEFICIARY_TREASURY=0x...
//   BENEFICIARY_COMMUNITY=0x...   BENEFICIARY_GRANTS=0x...
//   BENEFICIARY_FOUNDER=0x...
//
// If env addresses are absent, local test signers are used as stand-ins and
// the script says so loudly.
//
// Deployment order solves the chicken-and-egg (vaults need the token address;
// the token mints into the vaults): the token's CREATE address is predicted
// from the deployer nonce, the five vaults are deployed first pointing at
// that prediction, then the token is deployed into them. Assertions verify
// the prediction and every bucket balance before the table is printed.
const { ethers } = require("hardhat");

const DAY = 86400;

// Vesting schedules per bucket: [cliffSeconds, linearSeconds] after genesis.
// Founder follows the agreed norm: 12-month cliff, then 36-month linear.
// Treasury uses the same vault contract with a long cliff (24 months) and a
// slow 60-month linear release — a timelock-style reserve.
const SCHEDULES = {
  ecosystem: [180 * DAY, 1095 * DAY],
  treasury: [730 * DAY, 1825 * DAY],
  community: [90 * DAY, 730 * DAY],
  grants: [180 * DAY, 1095 * DAY],
  founder: [365 * DAY, 1095 * DAY],
};

async function main() {
  const { chainId } = await ethers.provider.getNetwork();
  if (chainId !== 31337n) {
    throw new Error(
      `Refusing to run: expected the local RTBNXH devnet (chainId 31337 placeholder), got chainId ${chainId}. ` +
        "This rehearsal is local-only; the final chain ID for RTBNXH is an owner decision."
    );
  }
  console.log("Target: local RTBNXH-parameter devnet — chainId 31337 is a LOCAL PLACEHOLDER, not the final chain ID.\n");

  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const env = process.env;
  const usingStandIns = !env.MULTISIG;

  const multisig = env.MULTISIG || signers[1].address;
  const beneficiaries = {
    ecosystem: env.BENEFICIARY_ECOSYSTEM || signers[2].address,
    treasury: env.BENEFICIARY_TREASURY || signers[3].address,
    community: env.BENEFICIARY_COMMUNITY || signers[4].address,
    grants: env.BENEFICIARY_GRANTS || signers[5].address,
    founder: env.BENEFICIARY_FOUNDER || signers[6].address,
  };
  const liquidityWallet = env.LIQUIDITY_WALLET || signers[7].address;

  if (usingStandIns) {
    console.log("!! No env addresses supplied — using LOCAL TEST SIGNERS as stand-ins.");
    console.log("!! This is a local rehearsal deployment, not a real genesis.\n");
  }

  const startNonce = await ethers.provider.getTransactionCount(deployer.address);
  const vaultOrder = ["ecosystem", "treasury", "community", "grants", "founder"];
  // Token deploys after the 5 vaults: its CREATE address is predictable now.
  const predictedToken = ethers.getCreateAddress({ from: deployer.address, nonce: startNonce + vaultOrder.length });
  const genesisTime = (await ethers.provider.getBlock("latest")).timestamp;

  console.log(`Deployer:        ${deployer.address} (nonce ${startNonce})`);
  console.log(`Predicted token: ${predictedToken}`);
  console.log(`Genesis time:    ${genesisTime} (${new Date(genesisTime * 1000).toISOString()})\n`);

  // 1) Deploy the five vesting vaults, all pointing at the predicted token.
  const Vault = await ethers.getContractFactory("VestingVault");
  const vaults = {};
  for (const name of vaultOrder) {
    const [cliff, linear] = SCHEDULES[name];
    const vault = await Vault.deploy(predictedToken, beneficiaries[name], multisig, genesisTime, cliff, linear);
    await vault.waitForDeployment();
    vaults[name] = await vault.getAddress();
    console.log(`VestingVault[${name}] deployed: ${vaults[name]}  (cliff ${cliff / DAY}d, linear ${linear / DAY}d)`);
  }

  // 2) Deploy the token — it mints the full 21M into the vaults + liquidity.
  const Token = await ethers.getContractFactory("RTBNXH");
  const token = await Token.deploy(
    vaults.ecosystem,
    vaults.treasury,
    vaults.community,
    liquidityWallet,
    vaults.grants,
    vaults.founder
  );
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  if (tokenAddress !== predictedToken) {
    throw new Error(`Token address mismatch: predicted ${predictedToken}, got ${tokenAddress}`);
  }
  console.log(`\nRTBNXH token deployed: ${tokenAddress} (prediction verified)`);

  // 3) Verify and print the genesis allocation table.
  const total = await token.totalSupply();
  const rows = [
    ["Ecosystem", await token.ECOSYSTEM_BPS(), vaults.ecosystem, "vault"],
    ["Treasury reserve", await token.TREASURY_BPS(), vaults.treasury, "vault"],
    ["Community & airdrops", await token.COMMUNITY_BPS(), vaults.community, "vault"],
    ["Liquidity", await token.LIQUIDITY_BPS(), liquidityWallet, "wallet"],
    ["Grants & partners", await token.GRANTS_BPS(), vaults.grants, "vault"],
    ["Founder", await token.FOUNDER_BPS(), vaults.founder, "vault"],
  ];

  console.log("\n=== RTBNXH GENESIS ALLOCATION ===");
  console.log("Bucket                 Share     Amount (RTBNXH)        Holder");
  let sum = 0n;
  for (const [name, bps, holder, kind] of rows) {
    const bal = await token.balanceOf(holder);
    sum += bal;
    console.log(
      `${name.padEnd(22)} ${(Number(bps) / 100).toFixed(2).padStart(6)}%  ${ethers.formatEther(bal).padStart(18)}  ${holder} (${kind})`
    );
  }
  console.log(`TOTAL SUPPLY           100.00%  ${ethers.formatEther(total).padStart(18)}`);
  if (sum !== total || total !== ethers.parseEther("21000000")) {
    throw new Error("Genesis allocation does NOT sum to exactly 21,000,000 — aborting.");
  }
  console.log("Verified: buckets sum to exactly 21,000,000 RTBNXH. No mint function exists.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
