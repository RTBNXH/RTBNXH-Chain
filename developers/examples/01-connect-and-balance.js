'use strict';
/**
 * 01 — Connect to an RTBNXH node, read balances, send ETH.
 * Run:  node examples/01-connect-and-balance.js
 */
const { RtbnxhClient } = require('../sdk');
const { RPC_URL, ACCOUNT_0, ACCOUNT_1 } = require('./env');

async function main() {
  const client = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: ACCOUNT_0.privateKey });
  const net = await client.connect();
  console.log(`connected: chainId=${net.chainId} rpc=${net.rpcUrl}`);
  console.log(`block number: ${await client.getBlockNumber()}`);

  const before0 = await client.getBalance(ACCOUNT_0.address);
  const before1 = await client.getBalance(ACCOUNT_1.address);
  console.log(`account #0 ${ACCOUNT_0.address}: ${client.formatEth(before0)} ETH`);
  console.log(`account #1 ${ACCOUNT_1.address}: ${client.formatEth(before1)} ETH`);

  const gas = await client.estimateGas({ to: ACCOUNT_1.address, value: 10n ** 16n });
  console.log(`estimateGas for a plain ETH transfer: ${gas}`);

  const tx = await client.sendEth(ACCOUNT_1.address, '0.01');
  console.log(`sent 0.01 ETH, tx: ${tx.hash}`);
  const receipt = await tx.wait();
  console.log(`mined in block ${receipt.blockNumber}, status ${receipt.status}`);

  // Read at the receipt's block: a deterministic post-state view.
  const after1 = await client.getBalance(ACCOUNT_1.address, receipt.blockNumber);
  console.log(`account #1 after: ${client.formatEth(after1)} ETH (delta ${client.formatEth(after1 - before1)} ETH)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
