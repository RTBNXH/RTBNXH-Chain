const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const SUPPLY = ethers.parseEther("21000000"); // exactly 21,000,000 * 1e18
const T = (wholeTokens) => ethers.parseEther(String(wholeTokens));

async function deployToken(factoryName, addrs) {
  const Factory = await ethers.getContractFactory(factoryName);
  const token = await Factory.deploy(
    addrs.ecosystem,
    addrs.treasury,
    addrs.community,
    addrs.liquidity,
    addrs.grants,
    addrs.founder
  );
  await token.waitForDeployment();
  return token;
}

describe("RTBNXH token", function () {
  let signers, addrs;

  beforeEach(async function () {
    signers = await ethers.getSigners();
    addrs = {
      ecosystem: signers[1].address,
      treasury: signers[2].address,
      community: signers[3].address,
      liquidity: signers[4].address,
      grants: signers[5].address,
      founder: signers[6].address,
    };
  });

  describe("genesis allocation — FOUNDER_BPS = 100 (1%)", function () {
    let token;
    beforeEach(async function () {
      token = await deployToken("RTBNXH", addrs);
    });

    it("has exactly 21,000,000 total supply at genesis", async function () {
      expect(await token.totalSupply()).to.equal(SUPPLY);
      expect(await token.MAX_SUPPLY()).to.equal(SUPPLY);
    });

    it("is a plain 18-decimal ERC-20 named RTBNXH", async function () {
      expect(await token.decimals()).to.equal(18);
      expect(await token.name()).to.equal("RTBNXH");
      expect(await token.symbol()).to.equal("RTBNXH");
    });

    it("mints the exact bucket amounts", async function () {
      expect(await token.balanceOf(addrs.ecosystem)).to.equal(T(8190000)); // 39%
      expect(await token.balanceOf(addrs.treasury)).to.equal(T(6300000)); // 30%
      expect(await token.balanceOf(addrs.community)).to.equal(T(2100000)); // 10%
      expect(await token.balanceOf(addrs.liquidity)).to.equal(T(2100000)); // 10%
      expect(await token.balanceOf(addrs.grants)).to.equal(T(2100000)); // 10%
      expect(await token.balanceOf(addrs.founder)).to.equal(T(210000)); // 1%
    });

    it("bucket balances sum to exactly the total supply", async function () {
      let sum = 0n;
      for (const a of Object.values(addrs)) sum += await token.balanceOf(a);
      expect(sum).to.equal(await token.totalSupply());
    });

    it("exposes the allocation constants (ecosystem = 39% at founder 1%)", async function () {
      expect(await token.FOUNDER_BPS()).to.equal(100);
      expect(await token.ECOSYSTEM_BPS()).to.equal(3900);
      expect(await token.TREASURY_BPS()).to.equal(3000);
    });
  });

  describe("genesis allocation — FOUNDER_BPS = 50 (0.5%)", function () {
    it("founder gets 105,000 and the freed 0.5% goes to Ecosystem", async function () {
      const token = await deployToken("RTBNXH_Founder50", addrs);
      expect(await token.FOUNDER_BPS()).to.equal(50);
      expect(await token.ECOSYSTEM_BPS()).to.equal(3950); // 39.5%
      expect(await token.balanceOf(addrs.founder)).to.equal(T(105000)); // 0.5%
      expect(await token.balanceOf(addrs.ecosystem)).to.equal(T(8295000)); // 39.5%
      expect(await token.balanceOf(addrs.treasury)).to.equal(T(6300000));
      expect(await token.balanceOf(addrs.community)).to.equal(T(2100000));
      expect(await token.balanceOf(addrs.liquidity)).to.equal(T(2100000));
      expect(await token.balanceOf(addrs.grants)).to.equal(T(2100000));
      expect(await token.totalSupply()).to.equal(SUPPLY); // still exactly 21M
    });
  });

  describe("no mint path exists", function () {
    let token;
    beforeEach(async function () {
      token = await deployToken("RTBNXH", addrs);
    });

    it("the deployed ABI contains no mint / burn / owner functions", async function () {
      const artifact = await hre.artifacts.readArtifact("RTBNXH");
      const fnNames = artifact.abi.filter((e) => e.type === "function").map((e) => e.name);
      expect(fnNames).to.not.include("mint");
      expect(fnNames).to.not.include("mintTo");
      expect(fnNames).to.not.include("burn");
      expect(fnNames).to.not.include("owner");
      expect(fnNames).to.not.include("setMinter");
    });

    it("calling mint through a foreign interface fails", async function () {
      // Probe: attach an interface that *claims* a mint function exists and
      // try to call it against the deployed bytecode. The call must fail
      // because the function simply is not there.
      const probe = new ethers.Contract(
        await token.getAddress(),
        ["function mint(address to, uint256 amount)"],
        signers[0]
      );
      await expect(probe.mint(signers[0].address, 1n)).to.be.reverted;
      expect(await token.totalSupply()).to.equal(SUPPLY); // unchanged
    });

    it("the contract object exposes no mint method", async function () {
      expect(token.mint).to.equal(undefined);
    });
  });

  describe("ERC20Votes checkpoints", function () {
    it("delegation activates votes and getPastVotes tracks history", async function () {
      const token = await deployToken("RTBNXH", addrs);
      const liquidityWallet = signers[4];
      const alice = signers[7];
      const liqAmount = T(2100000);

      // No votes before delegation (ERC20Votes requires explicit delegation).
      expect(await token.getVotes(liquidityWallet.address)).to.equal(0);

      await token.connect(liquidityWallet).delegate(liquidityWallet.address);
      expect(await token.getVotes(liquidityWallet.address)).to.equal(liqAmount);

      const checkpointBlock = await ethers.provider.getBlockNumber();

      // Move 1,000 RTBNXH out; votes must follow the balance.
      await token.connect(liquidityWallet).transfer(alice.address, T(1000));
      await hre.network.provider.send("evm_mine", []); // ensure a later block exists

      expect(await token.getVotes(liquidityWallet.address)).to.equal(liqAmount - T(1000));
      // Historical checkpoint still shows the pre-transfer voting power.
      expect(await token.getPastVotes(liquidityWallet.address, checkpointBlock)).to.equal(liqAmount);
      // Total-supply checkpoint exists too (governance quorum reads this).
      expect(await token.getPastTotalSupply(checkpointBlock)).to.equal(SUPPLY);
    });
  });
});

describe("VestingVault", function () {
  const CLIFF = 100; // seconds (test-scale schedule)
  const LINEAR = 1000; // seconds
  const VAULT_AMOUNT = T(210000); // founder bucket at 1%
  // Hardhat mines each block at +1s, so a live release() lands a second or
  // two past the target timestamp. At test scale, vesting accrues
  // VAULT_AMOUNT / LINEAR = 210 tokens per second; DRIFT allows 3 seconds
  // of that accrual — far too small to hide a real accounting bug (a
  // double-pay would be off by ~105,000 tokens), large enough for the
  // block-timestamp drift. Exact vesting math is asserted separately and
  // precisely through vestedAmount(timestamp), which takes its timestamp
  // as a parameter and has no drift at all.
  const DRIFT = (VAULT_AMOUNT / BigInt(LINEAR)) * 3n;

  let token, vault, start;
  let beneficiary, multisig, founderBucketHolder, stranger;

  beforeEach(async function () {
    const signers = await ethers.getSigners();
    const addrs = {
      ecosystem: signers[1].address,
      treasury: signers[2].address,
      community: signers[3].address,
      liquidity: signers[4].address,
      grants: signers[5].address,
      founder: signers[6].address, // stands in as the mint target in tests
    };
    founderBucketHolder = signers[6];
    beneficiary = signers[8];
    multisig = signers[9];
    stranger = signers[10];

    token = await deployToken("RTBNXH", addrs);

    start = await time.latest();
    const Vault = await ethers.getContractFactory("VestingVault");
    vault = await Vault.deploy(
      await token.getAddress(),
      beneficiary.address,
      multisig.address, // owner: oversight only, no fund powers
      start,
      CLIFF,
      LINEAR
    );
    await vault.waitForDeployment();

    // Fund the vault with the founder bucket (in production the token mints
    // directly into the vault at genesis; here we transfer to keep the test
    // deployment order simple — the vault's accounting is identical).
    await token.connect(founderBucketHolder).transfer(await vault.getAddress(), VAULT_AMOUNT);
  });

  it("records the schedule and parties immutably", async function () {
    expect(await vault.beneficiary()).to.equal(beneficiary.address);
    expect(await vault.owner()).to.equal(multisig.address);
    expect(await vault.cliffEnd()).to.equal(start + CLIFF);
    expect(await vault.vestingEnd()).to.equal(start + CLIFF + LINEAR);
    expect(await vault.totalAllocated()).to.equal(VAULT_AMOUNT);
  });

  it("vests exactly 0 before and at the cliff", async function () {
    expect(await vault.vestedAmount(start)).to.equal(0);
    expect(await vault.vestedAmount(start + CLIFF - 1)).to.equal(0);
    expect(await vault.vestedAmount(start + CLIFF)).to.equal(0); // linear starts AT the cliff
    expect(await vault.releasable()).to.equal(0);
  });

  it("release() reverts before the cliff — for beneficiary, owner, anyone", async function () {
    await expect(vault.connect(beneficiary).release()).to.be.revertedWithCustomError(vault, "NothingReleasable");
    await expect(vault.connect(multisig).release()).to.be.revertedWithCustomError(vault, "NothingReleasable");
  });

  it("vests linearly after the cliff (exact math via vestedAmount)", async function () {
    expect(await vault.vestedAmount(start + CLIFF + 250)).to.equal(VAULT_AMOUNT / 4n);
    expect(await vault.vestedAmount(start + CLIFF + 500)).to.equal(VAULT_AMOUNT / 2n);
    expect(await vault.vestedAmount(start + CLIFF + 750)).to.equal((VAULT_AMOUNT * 3n) / 4n);
  });

  it("vests the full amount at and after the vesting end", async function () {
    expect(await vault.vestedAmount(start + CLIFF + LINEAR)).to.equal(VAULT_AMOUNT);
    expect(await vault.vestedAmount(start + CLIFF + LINEAR + 99999)).to.equal(VAULT_AMOUNT);
  });

  it("release pays the vested amount to the beneficiary — even when a stranger calls it", async function () {
    await time.increaseTo(start + CLIFF + 500); // halfway through linear period
    const expected = await vault.releasable();
    expect(expected).to.be.closeTo(VAULT_AMOUNT / 2n, DRIFT); // ~half (see DRIFT note)

    const before = await token.balanceOf(beneficiary.address);
    await vault.connect(stranger).release(); // permissionless caller
    const after = await token.balanceOf(beneficiary.address);

    expect(after - before).to.be.closeTo(expected, DRIFT);
    expect(await vault.released()).to.equal(after - before);
    // The caller and the owner got nothing.
    expect(await token.balanceOf(stranger.address)).to.equal(0);
    expect(await token.balanceOf(multisig.address)).to.equal(0);
  });

  it("a second immediate release pays only newly-vested seconds — never a double-pay", async function () {
    await time.increaseTo(start + CLIFF + 500);
    await vault.release();
    const releasedAfterFirst = await vault.released();
    expect(releasedAfterFirst).to.be.closeTo(VAULT_AMOUNT / 2n, DRIFT);
    // One block later only ~1 more second has vested (210 tokens at test
    // scale): the second release may pay that sliver, but it must NOT pay
    // the first half again. Cumulative released can never exceed vested.
    await vault.release();
    const releasedAfterSecond = await vault.released();
    expect(releasedAfterSecond - releasedAfterFirst).to.be.lte(DRIFT);
    expect(releasedAfterSecond).to.be.lte(await vault.vestedAmount(await time.latest()));
  });

  it("releases the full allocation by the end of the schedule", async function () {
    await time.increaseTo(start + CLIFF + 500);
    await vault.release();
    await time.increaseTo(start + CLIFF + LINEAR + 10);
    await vault.release();
    expect(await token.balanceOf(beneficiary.address)).to.equal(VAULT_AMOUNT);
    expect(await token.balanceOf(await vault.getAddress())).to.equal(0);
    expect(await vault.released()).to.equal(VAULT_AMOUNT);
    expect(await vault.releasable()).to.equal(0);
  });

  it("has no withdrawal / sweep / redirect escape hatch in its ABI", async function () {
    const artifact = await hre.artifacts.readArtifact("VestingVault");
    const fnNames = artifact.abi.filter((e) => e.type === "function").map((e) => e.name);
    for (const forbidden of ["withdraw", "sweep", "rescue", "setBeneficiary", "setOwner", "pause", "emergencyWithdraw"]) {
      expect(fnNames, `unexpected function ${forbidden}`).to.not.include(forbidden);
    }
  });

  it("the owner (multisig) cannot pull tokens out early by any path", async function () {
    // Owner's only interactions are the public views + release(); release()
    // before the cliff reverts, and after the cliff pays the beneficiary.
    await time.increaseTo(start + CLIFF + 250);
    await vault.connect(multisig).release();
    expect(await token.balanceOf(multisig.address)).to.equal(0);
    expect(await token.balanceOf(beneficiary.address)).to.be.closeTo(VAULT_AMOUNT / 4n, DRIFT);
  });
});
