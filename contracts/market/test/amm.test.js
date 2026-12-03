const { expect } = require("chai");
const { ethers } = require("hardhat");

// RtbnxhFactory / RtbnxhPair / RtbnxhRouter — constant-product AMM in the
// Uniswap V2 design. Swap expectations are computed independently in JS
// from the 0.3%-fee formula and compared exactly.
describe("RTBNXH AMM (V2 design)", function () {
  let deployer, trader, recipient;
  let weth, tokenA, tokenB, tokenC, factory, router;
  const MAX = ethers.MaxUint256;

  const E = (n) => ethers.parseEther(n.toString());

  // Independent JS mirror of the pair's pricing formula.
  function getAmountOut(amountIn, reserveIn, reserveOut) {
    const amountInWithFee = amountIn * 997n;
    return (amountInWithFee * reserveOut) / (reserveIn * 1000n + amountInWithFee);
  }
  function getAmountIn(amountOut, reserveIn, reserveOut) {
    return (reserveIn * amountOut * 1000n) / ((reserveOut - amountOut) * 997n) + 1n;
  }
  function deadline() {
    return Math.floor(Date.now() / 1000) + 3600;
  }

  async function setup() {
    [deployer, trader, recipient] = await ethers.getSigners();
    const WETH = await ethers.getContractFactory("WETH");
    weth = await WETH.deploy();
    const Mock = await ethers.getContractFactory("MockERC20");
    tokenA = await Mock.deploy("Token A", "TKA", 18);
    tokenB = await Mock.deploy("Token B", "TKB", 18);
    tokenC = await Mock.deploy("Token C", "TKC", 18);
    const Factory = await ethers.getContractFactory("RtbnxhFactory");
    factory = await Factory.deploy(deployer.address);
    const Router = await ethers.getContractFactory("RtbnxhRouter");
    router = await Router.deploy(await factory.getAddress(), await weth.getAddress());

    for (const t of [tokenA, tokenB, tokenC]) {
      await t.mint(deployer.address, E(1_000_000));
      await t.mint(trader.address, E(1_000_000));
      await t.connect(deployer).approve(await router.getAddress(), MAX);
      await t.connect(trader).approve(await router.getAddress(), MAX);
    }
  }

  async function pairFor(tokenX, tokenY) {
    const pairAddr = await factory.getPair(
      await tokenX.getAddress(),
      await tokenY.getAddress()
    );
    return ethers.getContractAt("RtbnxhPair", pairAddr);
  }

  beforeEach(setup);

  it("factory creates a pair once, registered in both directions", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await factory.createPair(a, b);
    const pair = await factory.getPair(a, b);
    expect(pair).to.not.equal(ethers.ZeroAddress);
    expect(await factory.getPair(b, a)).to.equal(pair);
    expect(await factory.allPairsLength()).to.equal(1n);
    await expect(factory.createPair(a, b)).to.be.revertedWith("RTBNXH Factory: pair exists");
    await expect(factory.createPair(a, a)).to.be.revertedWith(
      "RTBNXH Factory: identical addresses"
    );
  });

  it("first liquidity deposit mints sqrt(x*y) minus the locked minimum", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());
    const pair = await pairFor(tokenA, tokenB);

    // sqrt(10000e18 * 10000e18) = 10000e18; provider gets that minus 1000.
    expect(await pair.balanceOf(deployer.address)).to.equal(E(10_000) - 1000n);
    // The minimum liquidity is permanently locked.
    expect(await pair.balanceOf("0x000000000000000000000000000000000000dEaD")).to.equal(1000n);
    const [r0, r1] = await pair.getReserves();
    expect(r0).to.equal(E(10_000));
    expect(r1).to.equal(E(10_000));
  });

  it("second deposit at the pool ratio mints proportional LP", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());
    const pair = await pairFor(tokenA, tokenB);
    const before = await pair.balanceOf(deployer.address);
    await router.addLiquidity(a, b, E(5_000), E(5_000), 0, 0, deployer.address, deadline());
    expect((await pair.balanceOf(deployer.address)) - before).to.equal(E(5_000));
  });

  it("off-ratio deposit is trimmed to the optimal amounts", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());
    const pair = await pairFor(tokenA, tokenB);
    const bBefore = await tokenB.balanceOf(deployer.address);
    // Offer 1000 A / 2000 B against a 1:1 pool: only 1000 B should be taken.
    await router.addLiquidity(a, b, E(1_000), E(2_000), 0, 0, deployer.address, deadline());
    expect(bBefore - (await tokenB.balanceOf(deployer.address))).to.equal(E(1_000));
    expect(await pair.balanceOf(deployer.address)).to.equal(E(11_000) - 1000n);
  });

  it("removeLiquidity returns the exact pro-rata share of both reserves", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(20_000), 0, 0, deployer.address, deadline());
    const pair = await pairFor(tokenA, tokenB);
    const liquidity = await pair.balanceOf(deployer.address);
    const totalSupply = await pair.totalSupply();
    const balA = await tokenA.balanceOf(await pair.getAddress());
    const balB = await tokenB.balanceOf(await pair.getAddress());
    // Mirror the pair's burn math exactly.
    const expectedA = (liquidity * balA) / totalSupply;
    const expectedB = (liquidity * balB) / totalSupply;

    await pair.approve(await router.getAddress(), MAX);
    const aBefore = await tokenA.balanceOf(deployer.address);
    const bBefore = await tokenB.balanceOf(deployer.address);
    await router.removeLiquidity(a, b, liquidity, 0, 0, deployer.address, deadline());
    expect((await tokenA.balanceOf(deployer.address)) - aBefore).to.equal(expectedA);
    expect((await tokenB.balanceOf(deployer.address)) - bBefore).to.equal(expectedB);
    expect(await pair.balanceOf(deployer.address)).to.equal(0n);
  });

  it("swap output matches the 0.3%-fee formula exactly", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());

    const amountIn = E(100);
    const expected = getAmountOut(amountIn, E(10_000), E(10_000));
    const quoted = await router.getAmountsOut(amountIn, [a, b]);
    expect(quoted[1]).to.equal(expected);

    const before = await tokenB.balanceOf(trader.address);
    await router
      .connect(trader)
      .swapExactTokensForTokens(amountIn, 0, [a, b], trader.address, deadline());
    expect((await tokenB.balanceOf(trader.address)) - before).to.equal(expected);
  });

  it("k never decreases across a swap (it grows by the retained fee)", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());
    const pair = await pairFor(tokenA, tokenB);
    const [r0Before, r1Before] = await pair.getReserves();
    const kBefore = r0Before * r1Before;

    await router
      .connect(trader)
      .swapExactTokensForTokens(E(100), 0, [a, b], trader.address, deadline());

    const [r0After, r1After] = await pair.getReserves();
    expect(r0After * r1After).to.be.gt(kBefore);
  });

  it("swap reverts when the slippage bound is tighter than the formula output", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());
    const expected = getAmountOut(E(100), E(10_000), E(10_000));
    await expect(
      router
        .connect(trader)
        .swapExactTokensForTokens(E(100), expected + 1n, [a, b], trader.address, deadline())
    ).to.be.revertedWith("RTBNXH Router: insufficient output amount");
  });

  it("exact-output swap charges exactly the formula input", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await router.addLiquidity(a, b, E(10_000), E(10_000), 0, 0, deployer.address, deadline());

    const amountOut = E(50);
    const expectedIn = getAmountIn(amountOut, E(10_000), E(10_000));
    const aBefore = await tokenA.balanceOf(trader.address);
    const bBefore = await tokenB.balanceOf(trader.address);
    await router
      .connect(trader)
      .swapTokensForExactTokens(amountOut, MAX, [a, b], trader.address, deadline());
    expect(aBefore - (await tokenA.balanceOf(trader.address))).to.equal(expectedIn);
    expect((await tokenB.balanceOf(trader.address)) - bBefore).to.equal(amountOut);
  });

  it("ETH pairs: addLiquidityETH and swapExactETHForTokens follow the same formula", async function () {
    const c = await tokenC.getAddress();
    const w = await weth.getAddress();
    await router.addLiquidityETH(c, E(1_000), 0, 0, deployer.address, deadline(), {
      value: E(1_000),
    });
    const pair = await pairFor(tokenC, weth);
    const [r0, r1] = await pair.getReserves();
    expect(r0 * r1).to.equal(E(1_000) * E(1_000)); // reserves are 1000/1000 in some order

    // Reserves from tokenC's perspective:
    const [reserveC, reserveW] =
      (await pair.token0()) === c ? [r0, r1] : [r1, r0];
    const amountIn = E(1);
    const expected = getAmountOut(amountIn, reserveW, reserveC);
    const before = await tokenC.balanceOf(trader.address);
    await router
      .connect(trader)
      .swapExactETHForTokens(0, [w, c], trader.address, deadline(), { value: amountIn });
    expect((await tokenC.balanceOf(trader.address)) - before).to.equal(expected);
  });

  it("swapExactTokensForETH pays ETH out to the recipient", async function () {
    const c = await tokenC.getAddress();
    const w = await weth.getAddress();
    await router.addLiquidityETH(c, E(1_000), 0, 0, deployer.address, deadline(), {
      value: E(1_000),
    });
    const pair = await pairFor(tokenC, weth);
    const [r0, r1] = await pair.getReserves();
    const [reserveC, reserveW] = (await pair.token0()) === c ? [r0, r1] : [r1, r0];
    const expected = getAmountOut(E(100), reserveC, reserveW);

    const ethBefore = await ethers.provider.getBalance(recipient.address);
    await router
      .connect(trader)
      .swapExactTokensForETH(E(100), 0, [c, w], recipient.address, deadline());
    const ethAfter = await ethers.provider.getBalance(recipient.address);
    expect(ethAfter - ethBefore).to.equal(expected);
  });

  it("an expired deadline reverts", async function () {
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    await expect(
      router.addLiquidity(a, b, E(100), E(100), 0, 0, deployer.address, 1)
    ).to.be.revertedWith("RTBNXH Router: expired");
  });
});
