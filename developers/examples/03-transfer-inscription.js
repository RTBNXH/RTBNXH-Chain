'use strict';
/**
 * 03 — Transfer an inscription (§4.2): a transaction TO the recipient
 * whose calldata is exactly the 32-byte inscription ID. Ownership itself
 * is indexer-derived state; what is on-chain, and verifiable here, is the
 * transfer transaction's exact form.
 * Run:  node examples/03-transfer-inscription.js
 */
const { RtbnxhClient, inscriptions } = require('../sdk');
const { RPC_URL, ACCOUNT_0, ACCOUNT_1 } = require('./env');

async function main() {
  const client = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: ACCOUNT_0.privateKey });

  const created = await client.inscribe('Transfer me — a note from example 03.', {
    mime: 'text/plain',
    params: { name: 'Example 03 Note' },
  });
  console.log(`created inscription: ${created.inscriptionId} (block ${created.receipt.blockNumber})`);
  console.log(`first owner:         ${ACCOUNT_0.address} (sent to the mint address, so §4.1 makes the sender the owner)`);

  const { hash, receipt } = await client.transferInscription(created.inscriptionId, ACCOUNT_1.address);
  console.log(`transfer tx:         ${hash} (block ${receipt.blockNumber}, status ${receipt.status})`);

  const tx = await client.getTransaction(hash);
  const ids = inscriptions.buildTransferCalldata(created.inscriptionId);
  console.log(`transfer calldata:   ${tx.data}`);
  console.log(`calldata is exactly the 32-byte ID: ${tx.data === ids && (tx.data.length - 2) / 2 === 32}`);
  console.log(`recipient (tx.to):   ${tx.to} == account #1: ${tx.to.toLowerCase() === ACCOUNT_1.address.toLowerCase()}`);
  console.log('ownership after this tx is indexer state: a conforming indexer now');
  console.log(`records ${ACCOUNT_1.address} as the owner of ${created.inscriptionId}.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
