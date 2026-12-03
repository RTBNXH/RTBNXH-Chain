'use strict';
/**
 * MarketClient — wrappers for the InscriptionMarket escrow contract
 * (contracts/market/src/InscriptionMarket.sol; spec §4.3 + §8).
 *
 * The flow, in protocol terms:
 *   1. deposit: the seller sends a §4.2 transfer of the inscription TO the
 *      market contract (calldata = exactly the 32-byte inscription ID).
 *      The contract's fallback records the seller as custodian.
 *   2. list:    fix a price in wei (ETH), optionally declaring the
 *      collection royalty the sale must pay (§8.2).
 *   3. buy:     the buyer pays exactly the price; the contract splits it
 *      (royalty / 2% protocol fee / seller, as pull payments) and emits
 *      the §4.3 protocol transfer event delivering the inscription.
 *   4. withdraw: sellers / royalty recipients / treasury pull their ETH.
 *
 * Royalties bind only inside this escrow (§8.3) — a peer-to-peer transfer
 * cannot be forced to pay. Public trading is gated on independent review
 * of these contracts; this client is for local/test networks.
 */
const { ethers } = require('ethers');
const inscriptions = require('./inscriptions');
const { getTransactionCountLatest } = require('./rpc');
const marketArtifact = require('./abi/InscriptionMarket.json');

class MarketClient {
  /**
   * @param {object} opts
   * @param {ethers.Provider|ethers.Signer} opts.runner  provider (read) or signer (write)
   * @param {string} opts.address  deployed InscriptionMarket address
   */
  constructor({ runner, address } = {}) {
    if (!runner) throw new Error('rtbnxh-sdk: MarketClient needs a provider or signer (runner)');
    if (!address) throw new Error('rtbnxh-sdk: MarketClient needs the market contract address');
    this.address = address;
    this.contract = new ethers.Contract(address, marketArtifact.abi, runner);
  }

  /** Deploy a fresh market (local/test networks). Returns { address, contract }. */
  static async deploy(runner, treasury) {
    const factory = new ethers.ContractFactory(marketArtifact.abi, marketArtifact.bytecode, runner);
    let overrides = {};
    if (runner && typeof runner.getAddress === 'function' && runner.provider) {
      overrides = { nonce: await getTransactionCountLatest(runner.provider, await runner.getAddress()) };
    }
    const contract = await factory.deploy(treasury, overrides);
    await contract.waitForDeployment();
    return { address: await contract.getAddress(), contract };
  }

  /** The exact calldata of a deposit (§4.2 transfer to the market). */
  static depositCalldata(inscriptionId) {
    return inscriptions.buildTransferCalldata(inscriptionId);
  }

  /**
   * Explicit next nonce for the runner, read at "latest" — see
   * RtbnxhClient._nextNonce for why this is pinned on every write
   * (several SDK objects may share one account; all writes here await
   * their receipts, so "latest" is always current).
   */
  async _overrides(extra = {}) {
    const runner = this.contract.runner;
    if (runner && typeof runner.getAddress === 'function' && runner.provider) {
      const nonce = await getTransactionCountLatest(runner.provider, await runner.getAddress());
      return { nonce, ...extra };
    }
    return extra;
  }

  /** Step 1 — deposit an inscription into escrow (signer = current owner). */
  async deposit(inscriptionId) {
    const signer = this.contract.runner;
    if (!signer || typeof signer.sendTransaction !== 'function') {
      throw new Error('rtbnxh-sdk: deposit needs a signer-backed MarketClient');
    }
    const tx = await signer.sendTransaction({
      to: this.address,
      value: 0,
      data: MarketClient.depositCalldata(inscriptionId),
      ...(await this._overrides()),
    });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: deposit tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, receipt };
  }

  /** Step 2 — list a deposited inscription. priceWei is a bigint (wei). */
  async list({ inscriptionId, priceWei, collectionId = ethers.ZeroHash, royaltyBps = 0, royaltyRecipient = ethers.ZeroAddress }) {
    const tx = await this.contract.list(inscriptionId, priceWei, collectionId, royaltyBps, royaltyRecipient, await this._overrides());
    const receipt = await tx.wait();
    const ev = receipt.logs
      .map((l) => { try { return this.contract.interface.parseLog(l); } catch { return null; } })
      .find((p) => p && p.name === 'Listed');
    return { hash: tx.hash, receipt, listingId: ev ? ev.args.listingId : undefined };
  }

  /** Step 3 — buy a listing, paying exactly its price. */
  async buy(listingId) {
    const listing = await this.getListing(listingId);
    if (!listing.active) throw new Error(`rtbnxh-sdk: listing ${listingId} is not active`);
    const tx = await this.contract.buy(listingId, await this._overrides({ value: listing.price }));
    const receipt = await tx.wait();
    const ev = receipt.logs
      .map((l) => { try { return this.contract.interface.parseLog(l); } catch { return null; } })
      .find((p) => p && p.name === 'Sold');
    return {
      hash: tx.hash,
      receipt,
      sale: ev ? {
        seller: ev.args.seller,
        price: ev.args.price,
        royaltyAmount: ev.args.royaltyAmount,
        protocolFeeAmount: ev.args.protocolFeeAmount,
      } : undefined,
    };
  }

  async cancel(listingId) {
    const tx = await this.contract.cancel(listingId, await this._overrides());
    return { hash: tx.hash, receipt: await tx.wait() };
  }

  async reclaim(inscriptionId) {
    const tx = await this.contract.reclaim(inscriptionId, await this._overrides());
    return { hash: tx.hash, receipt: await tx.wait() };
  }

  /** Step 4 — pull everything the market owes the caller. */
  async withdraw() {
    const tx = await this.contract.withdraw(await this._overrides());
    return { hash: tx.hash, receipt: await tx.wait() };
  }

  async getListing(listingId) {
    const l = await this.contract.listings(listingId);
    return {
      seller: l.seller, inscriptionId: l.inscriptionId, price: l.price,
      collectionId: l.collectionId, royaltyBps: Number(l.royaltyBps),
      royaltyRecipient: l.royaltyRecipient, active: l.active,
    };
  }

  async custodianOf(inscriptionId) { return this.contract.custodianOf(inscriptionId); }
  async pendingWithdrawal(address) { return this.contract.pendingWithdrawals(address); }
  async protocolFeeBps() { return Number(await this.contract.PROTOCOL_FEE_BPS()); }
}

module.exports = { MarketClient, marketArtifact };
