const { expect } = require("chai");
const { ethers } = require("hardhat");

// InscriptionMarket — protocol spec §4.3 (contract transfers) and §8
// (royalty settlement inside escrow). All expectations are exact to the wei.
describe("InscriptionMarket", function () {
  let market;
  let seller, buyer, other, royaltyRecipient, treasury;
  let idCounter = 0;

  const PRICE = ethers.parseEther("10");
  const COLLECTION = ethers.keccak256(ethers.toUtf8Bytes("collection-key"));

  function newId() {
    idCounter += 1;
    return ethers.keccak256(ethers.toUtf8Bytes(`inscription-${idCounter}`));
  }

  // The deposit IS the spec §4.2 transfer: a plain transaction to the
  // market whose calldata is exactly the 32-byte inscription ID.
  async function deposit(from, id) {
    await from.sendTransaction({ to: await market.getAddress(), data: id });
  }

  async function depositAndList(opts = {}) {
    const from = opts.from ?? seller;
    const id = newId();
    await deposit(from, id);
    await market
      .connect(from)
      .list(
        id,
        opts.price ?? PRICE,
        opts.collectionId ?? COLLECTION,
        opts.royaltyBps ?? 1000,
        opts.royaltyRecipient ?? royaltyRecipient.address
      );
    const listingId = (await market.nextListingId()) - 1n;
    return { id, listingId };
  }

  beforeEach(async function () {
    [seller, buyer, other, royaltyRecipient, treasury] = await ethers.getSigners();
    const Market = await ethers.getContractFactory("InscriptionMarket");
    market = await Market.deploy(treasury.address);
  });

  it("records custody when an inscription is transferred in (32-byte calldata tx)", async function () {
    const id = newId();
    await deposit(seller, id);
    expect(await market.custodianOf(id)).to.equal(seller.address);
  });

  it("rejects a second deposit of an inscription already in custody", async function () {
    const id = newId();
    await deposit(seller, id);
    await expect(deposit(other, id)).to.be.revertedWith(
      "RTBNXH Market: inscription already in custody"
    );
  });

  it("only the custodian can list", async function () {
    const id = newId();
    await deposit(seller, id);
    await expect(
      market.connect(other).list(id, PRICE, COLLECTION, 1000, royaltyRecipient.address)
    ).to.be.revertedWith("RTBNXH Market: caller is not the custodian");
  });

  it("rejects a royalty above the 2500 bps protocol cap", async function () {
    const id = newId();
    await deposit(seller, id);
    await expect(
      market.connect(seller).list(id, PRICE, COLLECTION, 2501, royaltyRecipient.address)
    ).to.be.revertedWith("RTBNXH Market: royalty exceeds 2500 bps cap");
  });

  it("settles a sale with exact splits and delivers via the protocol transfer event", async function () {
    const { id, listingId } = await depositAndList();

    const buyTx = market.connect(buyer).buy(listingId, { value: PRICE });
    await expect(buyTx)
      .to.emit(market, "rtbnxh_protocol_Transfer")
      .withArgs(buyer.address, id);
    await expect(buyTx)
      .to.emit(market, "Sold")
      .withArgs(
        listingId,
        id,
        buyer.address,
        seller.address,
        PRICE,
        ethers.parseEther("1"), // royalty: floor(10 ETH * 1000 / 10000)
        ethers.parseEther("0.2") // protocol fee: floor(10 ETH * 200 / 10000)
      );

    // Pull-payment credits, exact to the wei.
    expect(await market.pendingWithdrawals(seller.address)).to.equal(ethers.parseEther("8.8"));
    expect(await market.pendingWithdrawals(royaltyRecipient.address)).to.equal(
      ethers.parseEther("1")
    );
    expect(await market.pendingWithdrawals(treasury.address)).to.equal(ethers.parseEther("0.2"));

    // Listing closed, custody released.
    expect((await market.listings(listingId)).active).to.equal(false);
    expect(await market.custodianOf(id)).to.equal(ethers.ZeroAddress);
    expect(await market.activeListingOf(id)).to.equal(0n);
  });

  it("split math floors exactly on an awkward price", async function () {
    const price = 1_000_003n; // wei
    const royaltyBps = 333;
    const { listingId } = await depositAndList({ price, royaltyBps });
    await market.connect(buyer).buy(listingId, { value: price });

    const royalty = (price * BigInt(royaltyBps)) / 10_000n;
    const fee = (price * 200n) / 10_000n;
    expect(await market.pendingWithdrawals(royaltyRecipient.address)).to.equal(royalty);
    expect(await market.pendingWithdrawals(treasury.address)).to.equal(fee);
    expect(await market.pendingWithdrawals(seller.address)).to.equal(price - royalty - fee);
  });

  it("rejects a buy that pays anything other than the exact price", async function () {
    const { listingId } = await depositAndList();
    await expect(
      market.connect(buyer).buy(listingId, { value: PRICE - 1n })
    ).to.be.revertedWith("RTBNXH Market: must pay the exact price");
    await expect(
      market.connect(buyer).buy(listingId, { value: PRICE + 1n })
    ).to.be.revertedWith("RTBNXH Market: must pay the exact price");
  });

  it("a settled listing cannot be bought twice", async function () {
    const { listingId } = await depositAndList();
    await market.connect(buyer).buy(listingId, { value: PRICE });
    await expect(market.connect(other).buy(listingId, { value: PRICE })).to.be.revertedWith(
      "RTBNXH Market: listing is not active"
    );
  });

  it("cancel returns the inscription to the seller via the protocol transfer event", async function () {
    const { id, listingId } = await depositAndList();
    await expect(market.connect(seller).cancel(listingId))
      .to.emit(market, "rtbnxh_protocol_Transfer")
      .withArgs(seller.address, id);
    expect((await market.listings(listingId)).active).to.equal(false);
    expect(await market.custodianOf(id)).to.equal(ethers.ZeroAddress);
    // And it can no longer be bought.
    await expect(market.connect(buyer).buy(listingId, { value: PRICE })).to.be.revertedWith(
      "RTBNXH Market: listing is not active"
    );
  });

  it("a non-seller cannot cancel", async function () {
    const { listingId } = await depositAndList();
    await expect(market.connect(other).cancel(listingId)).to.be.revertedWith(
      "RTBNXH Market: caller is not the seller"
    );
  });

  it("reclaim returns an unlisted deposit to its custodian", async function () {
    const id = newId();
    await deposit(seller, id);
    await expect(market.connect(seller).reclaim(id))
      .to.emit(market, "rtbnxh_protocol_Transfer")
      .withArgs(seller.address, id);
    expect(await market.custodianOf(id)).to.equal(ethers.ZeroAddress);
  });

  it("withdraw pays the credited amount exactly once", async function () {
    const { listingId } = await depositAndList();
    await market.connect(buyer).buy(listingId, { value: PRICE });

    await expect(market.connect(seller).withdraw()).to.changeEtherBalance(
      seller,
      ethers.parseEther("8.8")
    );
    expect(await market.pendingWithdrawals(seller.address)).to.equal(0n);
    await expect(market.connect(seller).withdraw()).to.be.revertedWith(
      "RTBNXH Market: nothing to withdraw"
    );
  });

  it("withdraw with no credit reverts", async function () {
    await expect(market.connect(other).withdraw()).to.be.revertedWith(
      "RTBNXH Market: nothing to withdraw"
    );
  });

  it("reentrancy: a malicious payee cannot double-withdraw or re-enter buy", async function () {
    const Malicious = await ethers.getContractFactory("MaliciousPayee");
    const malicious = await Malicious.deploy(await market.getAddress());

    // Sale 1: the malicious contract is the royalty recipient (10% of 10 ETH = 1 ETH credit).
    const sale1 = await depositAndList({ royaltyRecipient: await malicious.getAddress() });
    await market.connect(buyer).buy(sale1.listingId, { value: PRICE });
    expect(await market.pendingWithdrawals(await malicious.getAddress())).to.equal(
      ethers.parseEther("1")
    );

    // Sale 2: an unrelated 1 ETH listing for the attacker to try to re-enter and buy.
    const sale2 = await depositAndList({
      price: ethers.parseEther("1"),
      royaltyBps: 0,
      royaltyRecipient: ethers.ZeroAddress,
      collectionId: ethers.ZeroHash,
    });
    await malicious.setTargetListing(sale2.listingId);

    // The attack: withdraw triggers receive(), which tries to re-enter
    // withdraw() and buy(). Both must fail; exactly 1 ETH is paid out, once.
    await malicious.attackWithdraw();

    expect(await malicious.reentryWithdrawSucceeded()).to.equal(false);
    expect(await malicious.reentryBuySucceeded()).to.equal(false);
    expect(await malicious.totalReceived()).to.equal(ethers.parseEther("1"));
    expect(await ethers.provider.getBalance(await malicious.getAddress())).to.equal(
      ethers.parseEther("1")
    );
    expect(await market.pendingWithdrawals(await malicious.getAddress())).to.equal(0n);
    // The target listing was untouched by the re-entry attempt.
    expect((await market.listings(sale2.listingId)).active).to.equal(true);
  });
});
