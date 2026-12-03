'use strict';
/**
 * 05 — Marketplace flow against a locally deployed InscriptionMarket
 * (spec §4.3 + §8): inscribe → deposit into escrow → list → buy → split.
 *
 * Price 1 ETH with a declared 10% collection royalty settles as:
 *   royalty 0.10 ETH · protocol fee 0.02 ETH (2%, PROTOCOL_FEE_BPS)
 *   seller 0.88 ETH — all as pull payments credited by the contract.
 *
 * The market contracts are NOT independently audited; public trading is
 * gated on that review. This example runs on the local devnet only.
 * Run:  node examples/05-market-list-and-buy.js
 */
const { ethers } = require('ethers');
const { RtbnxhClient, MarketClient } = require('../sdk');
const { RPC_URL, ACCOUNT_0, ACCOUNT_1, ACCOUNT_2_ADDRESS, ACCOUNT_3_ADDRESS } = require('./env');

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const sellerWallet = new ethers.Wallet(ACCOUNT_0.privateKey, provider);
  const buyerWallet = new ethers.Wallet(ACCOUNT_1.privateKey, provider);
  const treasury = ACCOUNT_2_ADDRESS;        // receives the protocol fee
  const royaltyRecipient = ACCOUNT_3_ADDRESS; // receives the declared royalty

  // Deploy a fresh market on the devnet.
  const { address: marketAddress, contract } = await MarketClient.deploy(sellerWallet, treasury);
  console.log(`market deployed:  ${marketAddress} (treasury ${treasury})`);
  console.log(`protocol fee:     ${await contract.PROTOCOL_FEE_BPS()} bps`);

  const seller = new MarketClient({ runner: sellerWallet, address: marketAddress });
  const buyer = new MarketClient({ runner: buyerWallet, address: marketAddress });

  // Inscribe something to sell.
  const client = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: ACCOUNT_0.privateKey });
  const art = await client.inscribe('Example 05 artwork — a one-of-one text piece.', {
    mime: 'text/plain', params: { name: 'Example 05 — for sale' },
  });
  // (A text payload keeps this example dependency-free; the market itself
  // is content-agnostic — it escrows inscription IDs, not content.)
  console.log(`inscription:      ${art.inscriptionId} (block ${art.receipt.blockNumber})`);

  // 1. Deposit: a §4.2 transfer of the inscription TO the market contract.
  const dep = await seller.deposit(art.inscriptionId);
  console.log(`deposit tx:       ${dep.hash}`);
  const custodian = await seller.custodianOf(art.inscriptionId);
  console.log(`custodianOf:      ${custodian} — the depositor of record (== seller: ${custodian === ACCOUNT_0.address}); the market holds the inscription while this is set`);

  // 2. List at 1 ETH with a declared 10% royalty.
  const price = ethers.parseEther('1');
  const listed = await seller.list({
    inscriptionId: art.inscriptionId, priceWei: price,
    collectionId: ethers.ZeroHash, royaltyBps: 1000, royaltyRecipient,
  });
  console.log(`list tx:          ${listed.hash} → listing #${listed.listingId}`);

  // 3. Buy from account #1 at exactly the listed price.
  const bought = await buyer.buy(listed.listingId);
  console.log(`buy tx:           ${bought.hash}`);
  console.log(`sale split:       price ${ethers.formatEther(bought.sale.price)} ETH = royalty ${ethers.formatEther(bought.sale.royaltyAmount)} + fee ${ethers.formatEther(bought.sale.protocolFeeAmount)} + seller ${ethers.formatEther(bought.sale.price - bought.sale.royaltyAmount - bought.sale.protocolFeeAmount)}`);

  // 4. Verify the pull-payment credits on-chain.
  console.log(`pending seller:   ${ethers.formatEther(await seller.pendingWithdrawal(ACCOUNT_0.address))} ETH`);
  console.log(`pending royalty:  ${ethers.formatEther(await seller.pendingWithdrawal(royaltyRecipient))} ETH`);
  console.log(`pending treasury: ${ethers.formatEther(await seller.pendingWithdrawal(treasury))} ETH`);
  console.log(`custody released: ${(await seller.custodianOf(art.inscriptionId)) === ethers.ZeroAddress} (the §4.3 event in the buy tx delivered the inscription to the buyer)`);

  // 5. Seller pulls their proceeds.
  const wd = await seller.withdraw();
  console.log(`withdraw tx:      ${wd.hash}`);
  console.log(`pending seller after withdraw: ${ethers.formatEther(await seller.pendingWithdrawal(ACCOUNT_0.address))} ETH`);
}

main().catch((e) => { console.error(e); process.exit(1); });
