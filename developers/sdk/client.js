'use strict';
/**
 * RtbnxhClient — a thin ethers v6 wrapper for talking to an RTBNXH node.
 *
 * RTBNXH is an Arbitrum Orbit chain with ETH as the native gas currency,
 * so everything here is standard EVM JSON-RPC. The chain ID is NOT final:
 * pass `expectedChainId` to check what you connected to, and never assume
 * a production value — the local devnet uses 31337 as a labeled placeholder.
 */
const { ethers } = require('ethers');
const inscriptions = require('./inscriptions');
const { getTransactionCountLatest } = require('./rpc');
const { mintAddressFor } = require('./constants');

class RtbnxhClient {
  /**
   * @param {object} opts
   * @param {string} opts.rpcUrl        HTTP(S) JSON-RPC endpoint
   * @param {string} [opts.privateKey]  signer key (omit for read-only)
   * @param {string} [opts.mintAddress] §4.1 mint address override. When
   *                                    omitted (the normal case), the mint
   *                                    address is DERIVED from the chain ID
   *                                    of the connected network per spec §2
   *                                    (decimal digits — see constants.js
   *                                    mintAddressFor) and cached on first
   *                                    use; read it via resolveMintAddress().
   *                                    The override exists for networks whose
   *                                    launch parameters depart from the §2
   *                                    pattern; it always wins.
   */
  constructor({ rpcUrl, privateKey, mintAddress } = {}) {
    if (!rpcUrl) throw new Error('rtbnxh-sdk: rpcUrl is required');
    if (mintAddress !== undefined && !ethers.isAddress(mintAddress))
      throw new Error(`rtbnxh-sdk: mintAddress is not a valid address: ${mintAddress}`);
    this.rpcUrl = rpcUrl;
    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.signer = privateKey ? new ethers.Wallet(privateKey, this.provider) : null;
    // Explicit override, or null until derived from the connected chain.
    // (Before the fix this defaulted to the 4663 constant, which silently
    // misattributed first ownership on every other chain.)
    this.mintAddress = mintAddress || null;
    this._mintAddressIsOverride = Boolean(mintAddress);
    this.inscriptions = inscriptions;
  }

  /**
   * The §4.1 mint address for the connected chain: the explicit override
   * when one was given, otherwise mintAddressFor(chainId) per spec §2,
   * resolved once and cached. Async because the chain ID comes from the
   * network — there is no correct synchronous default.
   */
  async resolveMintAddress() {
    if (this.mintAddress) return this.mintAddress;
    const chainId = await this.getChainId();
    this.mintAddress = mintAddressFor(chainId);
    return this.mintAddress;
  }

  /** Connect and report the network actually reached. */
  async connect() {
    const network = await this.provider.getNetwork();
    return { chainId: Number(network.chainId), name: network.name, rpcUrl: this.rpcUrl };
  }

  async getChainId() { return Number((await this.provider.getNetwork()).chainId); }
  async getBlockNumber() { return this.provider.getBlockNumber(); }

  /**
   * Balance in wei (bigint). Use formatEth() to display. Pass an explicit
   * blockTag (e.g. a receipt's blockNumber) for a deterministic read —
   * right after a send, a "latest" read can race a node's block view.
   */
  async getBalance(address, blockTag) {
    return blockTag === undefined
      ? this.provider.getBalance(address)
      : this.provider.getBalance(address, blockTag);
  }
  formatEth(wei) { return ethers.formatEther(wei); }

  async getBlock(blockNumberOrTag = 'latest', fullTransactions = false) {
    return this.provider.getBlock(blockNumberOrTag, fullTransactions);
  }
  async getTransaction(hash) { return this.provider.getTransaction(hash); }
  async getTransactionReceipt(hash) { return this.provider.getTransactionReceipt(hash); }

  /** Wait for a tx to be mined; resolves with the receipt (status 1 = success). */
  async waitForTransaction(hash, confirmations = 1) {
    return this.provider.waitForTransaction(hash, confirmations);
  }

  _requireSigner() {
    if (!this.signer) throw new Error('rtbnxh-sdk: this client is read-only — construct it with a privateKey to send transactions');
    return this.signer;
  }

  /**
   * The next nonce, read explicitly at "latest". Every send in this SDK
   * awaits its receipt before returning, so "latest" is always current —
   * and pinning it avoids the stale-nonce failures that ethers' default
   * "pending" population can produce against fast automining dev nodes
   * when several SDK objects share one account (observed on Hardhat).
   */
  async _nextNonce() {
    return getTransactionCountLatest(this.provider, this.signer.address);
  }

  /** Send ETH. amountEth is a decimal string, e.g. "0.01". Returns the tx response. */
  async sendEth(to, amountEth) {
    const signer = this._requireSigner();
    return signer.sendTransaction({ to, value: ethers.parseEther(String(amountEth)), nonce: await this._nextNonce() });
  }

  async estimateGas(tx) { return this.provider.estimateGas(tx); }
  async call(tx, blockTag) { return this.provider.call(tx, blockTag); }

  /**
   * Inscribe content (§3). Builds the data-URI calldata, sends it to the
   * mint address (so the sender becomes the first owner, §4.1), and waits
   * for the receipt. The inscription's ID is the transaction hash (§3.3).
   * @returns {{hash:string, inscriptionId:string, receipt:object, dataUri:string}}
   */
  async inscribe(content, { mime = 'text/plain', params, base64, to } = {}) {
    const signer = this._requireSigner();
    const dataUri = inscriptions.buildDataUri({ mime, content, params, base64 });
    const data = inscriptions.dataUriToCalldata(dataUri);
    const tx = await signer.sendTransaction({ to: to || (await this.resolveMintAddress()), value: 0, data, nonce: await this._nextNonce() });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: inscription tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, inscriptionId: tx.hash, receipt, dataUri };
  }

  /** Inscribe a pre-built payload (collection key, rtbnxh-20 op, …). */
  async inscribePayload({ dataUri, calldata }, { to } = {}) {
    const signer = this._requireSigner();
    const data = calldata || inscriptions.dataUriToCalldata(dataUri);
    const tx = await signer.sendTransaction({ to: to || (await this.resolveMintAddress()), value: 0, data, nonce: await this._nextNonce() });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: inscription tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, inscriptionId: tx.hash, receipt };
  }

  /**
   * Transfer inscriptions (§4.2): a transaction TO the recipient whose
   * calldata is exactly the 32-byte ID (or up to 64 IDs concatenated).
   */
  async transferInscription(inscriptionIds, to) {
    const signer = this._requireSigner();
    const data = inscriptions.buildTransferCalldata(inscriptionIds);
    const tx = await signer.sendTransaction({ to, value: 0, data, nonce: await this._nextNonce() });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: transfer tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, receipt };
  }

  get signerAddress() { return this.signer ? this.signer.address : null; }
}

module.exports = { RtbnxhClient };
