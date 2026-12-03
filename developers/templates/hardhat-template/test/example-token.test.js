const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("ExampleToken (RTBNXH hardhat template)", function () {
  it("mints the whole supply once, to the deployer", async function () {
    const [deployer] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("ExampleToken")).deploy();
    expect(await token.totalSupply()).to.equal(ethers.parseEther("1000000"));
    expect(await token.balanceOf(deployer.address)).to.equal(ethers.parseEther("1000000"));
    // There is deliberately no mint function (supply fixed at deployment).
    expect(token.mint).to.equal(undefined);
  });

  it("transfers and enforces balances", async function () {
    const [, bob] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("ExampleToken")).deploy();
    await token.transfer(bob.address, ethers.parseEther("5"));
    expect(await token.balanceOf(bob.address)).to.equal(ethers.parseEther("5"));
    await expect(
      token.transfer(bob.address, ethers.parseEther("2000000"))
    ).to.be.revertedWith("ExampleToken: balance too low");
  });

  it("supports approve + transferFrom", async function () {
    const [deployer, bob, spender] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("ExampleToken")).deploy();
    await token.approve(spender.address, ethers.parseEther("7"));
    await token.connect(spender).transferFrom(deployer.address, bob.address, ethers.parseEther("7"));
    expect(await token.balanceOf(bob.address)).to.equal(ethers.parseEther("7"));
  });
});
