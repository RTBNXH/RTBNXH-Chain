// Local-network deployment rehearsal ONLY (Hardhat in-process chain).
// Deploys the market + AMM stack with placeholder OWNER_DECISION values and
// prints the addresses. Nothing here touches a live network.
const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();

  // OWNER_DECISION placeholders for local rehearsal: treasury and
  // feeToSetter are the deployer. Real deployments must substitute the
  // RTBNXH treasury multisig (treasury) and the governance address
  // (feeToSetter) chosen by the owner.
  const Market = await ethers.getContractFactory("InscriptionMarket");
  const market = await Market.deploy(deployer.address);

  const WETH = await ethers.getContractFactory("WETH");
  const weth = await WETH.deploy();

  const Factory = await ethers.getContractFactory("RtbnxhFactory");
  const factory = await Factory.deploy(deployer.address);

  const Router = await ethers.getContractFactory("RtbnxhRouter");
  const router = await Router.deploy(await factory.getAddress(), await weth.getAddress());

  console.log("InscriptionMarket:", await market.getAddress());
  console.log("WETH:             ", await weth.getAddress());
  console.log("RtbnxhFactory:    ", await factory.getAddress());
  console.log("RtbnxhRouter:     ", await router.getAddress());
  console.log("PROTOCOL_FEE_BPS: ", (await market.PROTOCOL_FEE_BPS()).toString());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
