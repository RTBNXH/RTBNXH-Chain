'use strict';
/**
 * 02 — Inscribe a small HTML app (protocol §3) and read it back.
 * The inscription's ID is its creating transaction's hash (§3.3).
 * Run:  node examples/02-inscribe-hello.js
 */
const { RtbnxhClient, inscriptions, MAX_PAYLOAD_BYTES } = require('../sdk');
const { RPC_URL, ACCOUNT_0 } = require('./env');

const APP = '<!doctype html><meta charset="utf-8"><title>Hello RTBNXH</title>' +
  '<body style="background:#0a0a0f;color:#e33;font-family:monospace">' +
  '<h1>Hello, RTBNXH</h1><p>A single-file app, inscribed in one transaction.</p>' +
  '<button onclick="this.textContent=Date.now()">tick</button></body>';

async function main() {
  const client = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: ACCOUNT_0.privateKey });
  console.log(`chainId: ${await client.getChainId()} (local devnet placeholder)`);

  const { hash, inscriptionId, receipt, dataUri } = await client.inscribe(APP, {
    mime: 'text/html',
    params: { name: 'Hello RTBNXH' },
  });
  console.log(`inscription tx:  ${hash}`);
  console.log(`inscription ID:  ${inscriptionId}  (== tx hash, §3.3)`);
  console.log(`mined in block:  ${receipt.blockNumber}, status ${receipt.status}`);
  console.log(`payload bytes:   ${Buffer.byteLength(APP)} of ${MAX_PAYLOAD_BYTES} max (§3.5)`);
  console.log(`data URI:        ${dataUri.slice(0, 110)}…`);

  // Read the transaction back and decode its calldata with the SDK parser —
  // the same parse the reference indexer performs.
  const tx = await client.getTransaction(hash);
  const parsed = inscriptions.parseDataUri(tx.data);
  console.log(`read back:       mime=${parsed.mime} kind=${parsed.kind} name="${parsed.params.name}" content=${parsed.content.length} bytes`);
  console.log(`content matches: ${parsed.content.toString('utf8') === APP}`);

  // The 65 KB cap is enforced by the builder before anything is sent.
  try {
    inscriptions.buildDataUri({ mime: 'text/plain', content: 'x'.repeat(MAX_PAYLOAD_BYTES + 1) });
    console.log('cap check:       FAILED — oversized payload was accepted');
    process.exitCode = 1;
  } catch (e) {
    console.log(`cap check:       oversized payload rejected — ${e.message}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
