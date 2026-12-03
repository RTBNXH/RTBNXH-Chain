'use strict';
/**
 * 04 — The full app-bound token flow (§9.2): inscribe an app, deploy an
 * rtbnxh-20 token bound to it, and validate the binding client-side.
 * "No app, no token": the deploy names the app in `app` AND carries
 * ;parent=<app ID> in its data URI. Indexers ignore deploys that fail
 * any §9.2 condition — the tick stays undeployed.
 * Run:  node examples/04-deploy-app-token.js
 */
const { RtbnxhClient, inscriptions } = require('../sdk');
const { RPC_URL, ACCOUNT_0 } = require('./env');

const DRUM_APP = '<!doctype html><meta charset="utf-8"><title>Mini Drum Pad</title>' +
  '<body style="background:#0a0a0f;color:#fff;font-family:monospace"><h1>Mini Drum Pad</h1>' +
  '<p>Four pads. (The full KAT instruments live in the ecosystem; this is a tutorial app.)</p>' +
  '<button onclick="new AudioContext().resume()">kick</button></body>';

async function main() {
  const client = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: ACCOUNT_0.privateKey });

  // 1. Inscribe the app. Only text/html inscriptions can bind a token (§9.2.2).
  const app = await client.inscribe(DRUM_APP, { mime: 'text/html', params: { name: 'Mini Drum Pad' } });
  console.log(`app inscription:  ${app.inscriptionId} (block ${app.receipt.blockNumber})`);

  // 2. Build the deploy. The builder emits both halves of the binding.
  const deploy = inscriptions.buildDeploy({
    tick: 'minipad', max: '21000000', lim: '1000', dec: 18, app: app.inscriptionId,
  });
  console.log(`deploy JSON:      ${JSON.stringify(deploy.json)}`);
  console.log(`deploy data URI:  ${deploy.dataUri.slice(0, 130)}…`);

  // 3. Validate the binding client-side against the §9.2 conditions.
  //    (Existence/ownership are checked against an indexer-shaped record;
  //    indexers re-evaluate them at the deploy's canonical position, §11.1.)
  const parsed = inscriptions.parseDataUri(deploy.dataUri);
  const verdict = inscriptions.validateDeployBinding({
    deployJson: parsed.jsonOp,
    parentParam: parsed.params.parent,
    appRecord: { id: app.inscriptionId, mime: 'text/html', owner: ACCOUNT_0.address },
    deployer: ACCOUNT_0.address,
  });
  for (const c of verdict.checks) console.log(`  [${c.ok ? 'ok' : 'FAIL'}] ${c.rule} — ${c.detail}`);
  console.log(`binding valid:    ${verdict.valid}`);
  if (!verdict.valid) process.exit(1);

  // 4. Inscribe the deploy. Its inscription ID is the deploy tx hash.
  const sent = await client.inscribePayload(deploy);
  console.log(`deploy inscribed: ${sent.inscriptionId} (block ${sent.receipt.blockNumber})`);
  console.log('A conforming indexer now defines token "minipad", permanently bound');
  console.log(`to app ${app.inscriptionId}. Mint with buildMint({ tick: "minipad", amt: "1000" }).`);

  // 5. Negative control: the same deploy WITHOUT the ;parent= binding is
  //    invalid under §9.2.4 — an indexer would ignore it entirely.
  const broken = inscriptions.validateDeployBinding({ deployJson: deploy.json, parentParam: undefined });
  console.log(`unbound deploy valid: ${broken.valid} (expected false — missing ;parent= binding)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
