'use strict';
/**
 * 07 — END-TO-END INTEGRATION TEST (Phase 6 WS10): the full canonical
 * RTBNXH journey on a fresh local chain, as one continuous flow:
 *
 *   inscribe an app → index it → register it → deploy an app-bound token
 *   → list + buy it on the escrow market → ownership verified end-to-end.
 *
 * LOCAL SIMULATION ONLY. The script starts its OWN scratch Anvil
 * (chain 31337, port E2E_ANVIL_PORT, default 8597) and its own indexer
 * instance (DB in a temp dir, API on E2E_INDEXER_PORT, default 8473),
 * and kills both on exit. It never touches the local-activation node.
 *
 * Every step is a real transaction or a real read against the real
 * services (SDK clients, the reference indexer's CLI + HTTP API, the
 * deployed contracts). Verdicts are printed as they happen and a JSON
 * summary is printed at the end (also written to E2E_OUT when set).
 * On the first failed step the script stops, prints the failure, and
 * exits 1 — a precise failure is a valid result; nothing is papered over.
 *
 * Run:  node examples/07-e2e-journey.js
 * Env:  E2E_ANVIL_PORT, E2E_INDEXER_PORT, E2E_OUT (JSON results path),
 *       E2E_KEEP=1 (keep the temp dir + print its path)
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const {
  RtbnxhClient, IndexerClient, MarketClient, RegistryClient, inscriptions,
} = require('../sdk');
const { sha256Hex } = require('../sdk/registry');
const { ACCOUNT_0, ACCOUNT_1, ACCOUNT_2_ADDRESS, ACCOUNT_3_ADDRESS } = require('./env');

const REPO = path.join(__dirname, '..', '..');
const INDEXER_DIR = path.join(REPO, 'indexer');
const ANVIL = path.join(os.homedir(), '.foundry', 'bin', 'anvil');
const ANVIL_PORT = Number(process.env.E2E_ANVIL_PORT || 8597);
const INDEXER_PORT = Number(process.env.E2E_INDEXER_PORT || 8473);
const RPC_URL = `http://127.0.0.1:${ANVIL_PORT}`;
const INDEXER_URL = `http://127.0.0.1:${INDEXER_PORT}`;
const CHAIN_ID = 31337;
// §2 mint-address pattern for chain 31337 (the indexer's derivation in
// indexer/src/chains.js). The SDK's DEFAULT_MINT_ADDRESS is the 4663
// placeholder, so the E2E passes this explicitly — see the report's
// SDK-gap list.
const MINT_ADDRESS = '0x0000000000000000000000000000000000031337';

const CREATOR = ACCOUNT_1;             // app creator, token deployer, seller, registrant
const BUYER = ACCOUNT_0;               // contract deployer, foreign-app creator, buyer
const TREASURY = ACCOUNT_2_ADDRESS;    // market protocol-fee recipient
const ROYALTY_TO = ACCOUNT_3_ADDRESS;  // declared royalty recipient

// The app under test: a small original single-file utility (a pocket
// metronome), written for this E2E. Decoded size is asserted ≤ 65,536.
const APP_HTML = '<!doctype html><meta charset="utf-8"><title>Pocket Metronome</title>' +
  '<body style="background:#101018;color:#f5f5f5;font-family:monospace;text-align:center">' +
  '<h1>Pocket Metronome</h1><div id="bpm" style="font-size:3em">120</div>' +
  '<input id="s" type="range" min="40" max="208" value="120" style="width:80%">' +
  '<p><button id="b" style="font-size:1.2em;padding:.4em 1.2em">START</button></p>' +
  '<div id="dot" style="font-size:2em">○</div>' +
  '<script>var c=null,t=null,on=false,s=document.getElementById("s"),d=document.getElementById("bpm"),o=document.getElementById("dot");' +
  's.oninput=function(){d.textContent=s.value;if(on){stop();start();}};' +
  'function tick(){var t0=c.currentTime,g=c.createOscillator(),v=c.createGain();g.frequency.value=880;' +
  'v.gain.setValueAtTime(0.001,t0);v.gain.exponentialRampToValueAtTime(0.4,t0+0.005);' +
  'v.gain.exponentialRampToValueAtTime(0.001,t0+0.07);g.connect(v);v.connect(c.destination);' +
  'g.start(t0);g.stop(t0+0.08);o.textContent=o.textContent==="●"?"○":"●";}' +
  'function start(){c=c||new (window.AudioContext||window.webkitAudioContext)();tick();t=setInterval(tick,60000/+s.value);}' +
  'function stop(){clearInterval(t);t=null;}' +
  'document.getElementById("b").onclick=function(){on=!on;this.textContent=on?"STOP":"START";if(on){start();}else{stop();}};</' +
  '</' + 'script></body>';

const FOREIGN_HTML = '<!doctype html><meta charset="utf-8"><title>Foreign Test App</title>' +
  '<p>A tiny app owned by a different account — the negative control\'s binding target.</p>';

const results = { label: 'LOCAL SIMULATION', chainId: CHAIN_ID, rpcUrl: RPC_URL, indexerUrl: INDEXER_URL, steps: [] };
let currentStep = null;
function beginStep(n, name) {
  currentStep = { step: n, name, verdicts: [], txs: {}, startedAt: new Date().toISOString(), t0: Date.now() };
  results.steps.push(currentStep);
  console.log(`\n=== STEP ${n}: ${name} ===`);
}
function verdict(name, ok, detail) {
  currentStep.verdicts.push({ name, ok: !!ok, detail });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
  if (!ok) throw new Error(`step ${currentStep.step} verdict failed: ${name} — ${detail}`);
}
function note(name, detail) {
  currentStep.verdicts.push({ name, ok: null, detail });
  console.log(`  [NOTE] ${name} — ${detail}`);
}
function tx(name, hash, extra = {}) {
  currentStep.txs[name] = { hash, ...extra };
  console.log(`  tx ${name}: ${hash}${extra.block != null ? ` (block ${extra.block})` : ''}`);
}
function endStep() {
  currentStep.durationMs = Date.now() - currentStep.t0;
  console.log(`  — step ${currentStep.step} done in ${currentStep.durationMs} ms`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The indexer API returns lowercase addresses; env.js carries EIP-55
// checksummed ones. All indexer-side comparisons go through lc().
const lc = (a) => String(a).toLowerCase();
const addrEq = (a, b) => lc(a) === lc(b);

async function waitForRpc() {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  for (let i = 0; i < 100; i++) {
    try { if (Number((await provider.getNetwork()).chainId) === CHAIN_ID) return provider; } catch { /* not up */ }
    await sleep(100);
  }
  throw new Error(`anvil on ${RPC_URL} never came up`);
}

function runIndexerScan(dbPath, from, to, startNumber) {
  return new Promise((resolve, reject) => {
    const args = ['src/cli.js', 'scan', '--chain', String(CHAIN_ID), '--rpc', RPC_URL,
      '--db', dbPath, '--from', String(from), '--to', String(to), '--start-number', String(startNumber),
      '--note', 'ws10 e2e'];
    const proc = spawn('node', args, { cwd: INDEXER_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('exit', (code) => {
      if (code !== 0) return reject(new Error(`indexer scan exited ${code}: ${err || out}`));
      const m = out.match(/SCAN COMPLETE (\{.*\})/);
      if (!m) return reject(new Error(`indexer scan: no SCAN COMPLETE line in output:\n${out}`));
      resolve(JSON.parse(m[1]));
    });
  });
}

async function startIndexerServer(dbPath) {
  const proc = spawn('node', ['src/cli.js', 'serve', '--chain', String(CHAIN_ID), '--db', dbPath,
    '--port', String(INDEXER_PORT)], { cwd: INDEXER_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
  const client = new IndexerClient(INDEXER_URL, { timeoutMs: 2000 });
  for (let i = 0; i < 100; i++) {
    try { await client.getStats(); return { proc, client }; } catch { await sleep(100); }
  }
  proc.kill();
  throw new Error(`indexer API on ${INDEXER_URL} never came up`);
}

async function mineBlocks(client, n) {
  for (let i = 0; i < n; i++) {
    const t = await client.sendEth(client.signerAddress, '0');
    await t.wait();
  }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtbnxh-e2e-'));
  const dbPath = path.join(tmp, 'indexer-31337.db');
  results.tmpDir = tmp;
  const anvil = spawn(ANVIL, ['--port', String(ANVIL_PORT), '--chain-id', String(CHAIN_ID), '--silent'],
    { stdio: 'ignore' });
  let server = null;
  try {
    const provider = await waitForRpc();
    const creatorWallet = new ethers.Wallet(CREATOR.privateKey, provider);
    const buyerWallet = new ethers.Wallet(BUYER.privateKey, provider);
    const creatorClient = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: CREATOR.privateKey, mintAddress: MINT_ADDRESS });
    const buyerClient = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: BUYER.privateKey, mintAddress: MINT_ADDRESS });

    // ---------------------------------------------------------- STEP 0
    beginStep(0, 'Setup — deploy InscriptionMarket + AppRegistry on the scratch chain');
    const marketDep = await MarketClient.deploy(buyerWallet, TREASURY);
    tx('deployMarket', marketDep.contract.deploymentTransaction().hash, { address: marketDep.address });
    results.marketAddress = marketDep.address;
    const registryDep = await RegistryClient.deploy(buyerWallet);
    tx('deployRegistry', registryDep.contract.deploymentTransaction().hash, { address: registryDep.address });
    results.registryAddress = registryDep.address;
    const sellerMarket = new MarketClient({ runner: creatorWallet, address: marketDep.address });
    const buyerMarket = new MarketClient({ runner: buyerWallet, address: marketDep.address });
    verdict('contracts deployed', true, `market ${marketDep.address}, registry ${registryDep.address}`);
    endStep();

    // ---------------------------------------------------------- STEP 1
    beginStep(1, 'Inscribe an app (plus a foreign-owned app for the negative control)');
    const appBytes = Buffer.byteLength(APP_HTML, 'utf8');
    verdict('app within cap', appBytes <= 65536, `decoded payload ${appBytes} bytes ≤ 65,536 (§3.5)`);
    const app = await creatorClient.inscribe(APP_HTML, { mime: 'text/html', params: { name: 'Pocket Metronome' } });
    tx('inscribeApp', app.inscriptionId, { block: app.receipt.blockNumber });
    results.appInscriptionId = app.inscriptionId;
    const foreign = await buyerClient.inscribe(FOREIGN_HTML, { mime: 'text/html', params: { name: 'Foreign Test App' } });
    tx('inscribeForeignApp', foreign.inscriptionId, { block: foreign.receipt.blockNumber });
    results.foreignInscriptionId = foreign.inscriptionId;
    await mineBlocks(buyerClient, 3);
    endStep();

    // ---------------------------------------------------------- STEP 2
    beginStep(2, 'Index the inscriptions (reference indexer, RTBNXH namespace) and verify');
    const tip1 = await provider.getBlockNumber();
    const scan1 = await runIndexerScan(dbPath, 0, tip1, 0);
    results.scan1 = scan1;
    verdict('scan 1 counters', scan1.counters.valid === 2 && scan1.counters.duplicates === 0,
      `valid=${scan1.counters.valid}, duplicates=${scan1.counters.duplicates}, rejected candidates=${scan1.counters.failedCandidates + scan1.counters.malformed + scan1.counters.oversize + scan1.counters.disallowed}, effectiveTo=${scan1.effectiveTo}, nextNumber=${scan1.nextNumber}`);
    const srv1 = await startIndexerServer(dbPath);
    server = srv1.proc;
    const indexer = srv1.client;
    const rec0 = await indexer.getInscription(0);
    verdict('app is inscription #0', rec0.id === app.inscriptionId && rec0.number === 0, `id ${rec0.id}`);
    verdict('creator recorded', addrEq(rec0.creator, CREATOR.address), `creator ${rec0.creator}`);
    verdict('owner is creator', addrEq(rec0.owner, CREATOR.address), `owner ${rec0.owner} (mint-address exception, §4.1)`);
    verdict('mime + sizes', rec0.mime === 'text/html' && rec0.content_size === appBytes,
      `mime ${rec0.mime}, content_size ${rec0.content_size} (source ${appBytes}), calldata size ${rec0.size}`);
    const served = await indexer.getContent(0);
    verdict('/content byte-identical', served.content.equals(Buffer.from(APP_HTML, 'utf8')),
      `${served.content.length} bytes served as ${served.mime}, byte-compared against the source`);
    const rec1 = await indexer.getInscription(1);
    verdict('foreign app is #1, owned by the other account',
      rec1.id === foreign.inscriptionId && addrEq(rec1.owner, BUYER.address), `owner ${rec1.owner}`);
    endStep();

    // ---------------------------------------------------------- STEP 3
    beginStep(3, 'Register the app in AppRegistry; verify with the indexer leg RUNNING');
    const appTx = await provider.getTransaction(app.inscriptionId);
    const parsedApp = inscriptions.parseDataUri(appTx.data);
    const contentHash = sha256Hex(parsedApp.content);
    results.contentHash = contentHash;
    verdict('hash from chain data', parsedApp.content.equals(Buffer.from(APP_HTML, 'utf8')),
      `SHA-256 over the decoded payload fetched from the creating tx: ${contentHash}`);
    const registry = new RegistryClient({ runner: creatorWallet, address: registryDep.address });
    const reg = await registry.registerApp({
      inscriptionId: app.inscriptionId, contentHash, name: 'Pocket Metronome', appType: 'text/html', version: '1.0.0',
    });
    tx('registerApp', reg.hash, { block: reg.receipt.blockNumber });
    const v1 = await registry.verifyApp(app.inscriptionId, indexer);
    results.verifyBeforeSale = v1;
    for (const c of v1.checks) console.log(`    [${c.status.toUpperCase()}] ${c.name}: ${c.detail}`);
    verdict('verifyApp checks all pass (indexer leg ran)',
      v1.checks.every((c) => c.status === 'pass') && v1.verified === true,
      v1.checks.map((c) => `${c.name}=${c.status}`).join(', ') + `; verified=${v1.verified}; warnings=${v1.warnings.length}`);
    endStep();

    // ---------------------------------------------------------- STEP 4
    beginStep(4, 'Deploy an app-bound rtbnxh-20 token (§9) + negative controls');
    const deploy = inscriptions.buildDeploy({
      tick: 'pocketmetro', max: '21000000', lim: '1000', dec: 18, app: app.inscriptionId,
    });
    const appRecord = { id: rec0.id, mime: rec0.mime, owner: rec0.owner };
    const goodVerdict = inscriptions.validateDeployBinding({
      deployJson: deploy.json, parentParam: inscriptions.parseDataUri(deploy.dataUri).params.parent,
      appRecord, deployer: CREATOR.address,
    });
    for (const c of goodVerdict.checks) console.log(`    [${c.ok ? 'ok' : 'FAIL'}] ${c.rule} — ${c.detail}`);
    verdict('valid deploy passes §9.2', goodVerdict.valid === true, `${goodVerdict.checks.length} checks`);
    const sentDeploy = await creatorClient.inscribePayload(deploy);
    tx('inscribeDeploy', sentDeploy.inscriptionId, { block: sentDeploy.receipt.blockNumber });
    results.deployInscriptionId = sentDeploy.inscriptionId;
    results.deployBlock = sentDeploy.receipt.blockNumber;

    // Negative control 1: bound to an app the deployer does NOT own.
    const negDeploy = inscriptions.buildDeploy({
      tick: 'foreignbind', max: '21000000', lim: '1000', dec: 18, app: foreign.inscriptionId,
    });
    const negVerdict = inscriptions.validateDeployBinding({
      deployJson: negDeploy.json, parentParam: inscriptions.parseDataUri(negDeploy.dataUri).params.parent,
      appRecord: { id: rec1.id, mime: rec1.mime, owner: rec1.owner }, deployer: CREATOR.address,
    });
    for (const c of negVerdict.checks) console.log(`    [${c.ok ? 'ok' : 'FAIL'}] ${c.rule} — ${c.detail}`);
    const negFailing = negVerdict.checks.filter((c) => !c.ok).map((c) => c.rule);
    verdict('negative control (foreign app) rejected', negVerdict.valid === false && negFailing.some((r) => r.includes('owns app')),
      `valid=${negVerdict.valid}, failing: ${negFailing.join('; ')}`);
    const sentNeg = await creatorClient.inscribePayload(negDeploy);
    tx('inscribeNegativeDeploy', sentNeg.inscriptionId, { block: sentNeg.receipt.blockNumber });
    results.negativeDeployInscriptionId = sentNeg.inscriptionId;

    // Negative control 2: no ;parent= binding at all (client-side only).
    const unboundUri = inscriptions.buildDataUri({
      mime: 'application/json',
      content: JSON.stringify({ p: 'rtbnxh-20', op: 'deploy', tick: 'pocketmetro', max: '21000000', lim: '1000', dec: 18, app: app.inscriptionId }),
    });
    const unboundParsed = inscriptions.parseDataUri(unboundUri);
    const unboundVerdict = inscriptions.validateDeployBinding({
      deployJson: unboundParsed.jsonOp, parentParam: unboundParsed.params.parent, appRecord, deployer: CREATOR.address,
    });
    const unboundFailing = unboundVerdict.checks.filter((c) => !c.ok).map((c) => c.rule);
    verdict('negative control (unbound) rejected', unboundVerdict.valid === false && unboundFailing.some((r) => r.includes('parent')),
      `valid=${unboundVerdict.valid}, failing: ${unboundFailing.join('; ')}`);
    endStep();

    // ---------------------------------------------------------- STEP 5
    beginStep(5, 'List + buy the app on InscriptionMarket; verify the settlement split');
    const dep = await sellerMarket.deposit(app.inscriptionId);
    tx('deposit', dep.hash, { block: dep.receipt.blockNumber });
    verdict('custodian is seller', (await sellerMarket.custodianOf(app.inscriptionId)) === CREATOR.address,
      'deposit fallback recorded the seller (§4.2 transfer to the market)');
    const price = ethers.parseEther('1');
    const listed = await sellerMarket.list({
      inscriptionId: app.inscriptionId, priceWei: price,
      collectionId: ethers.ZeroHash, royaltyBps: 1000, royaltyRecipient: ROYALTY_TO,
    });
    tx('list', listed.hash, { block: listed.receipt.blockNumber, listingId: String(listed.listingId) });
    results.listingId = String(listed.listingId);
    const bought = await buyerMarket.buy(listed.listingId);
    tx('buy', bought.hash, { block: bought.receipt.blockNumber });
    const expRoyalty = (price * 1000n) / 10000n;
    const expFee = (price * 200n) / 10000n;
    const expSeller = price - expRoyalty - expFee;
    const pendSeller = await sellerMarket.pendingWithdrawal(CREATOR.address);
    const pendRoyalty = await sellerMarket.pendingWithdrawal(ROYALTY_TO);
    const pendTreasury = await sellerMarket.pendingWithdrawal(TREASURY);
    verdict('settlement split to the wei',
      pendSeller === expSeller && pendRoyalty === expRoyalty && pendTreasury === expFee &&
      bought.sale.royaltyAmount === expRoyalty && bought.sale.protocolFeeAmount === expFee,
      `price 1 ETH → seller ${pendSeller} wei, royalty ${pendRoyalty} wei, protocol fee ${pendTreasury} wei`);
    verdict('custody released', (await sellerMarket.custodianOf(app.inscriptionId)) === ethers.ZeroAddress,
      'custodianOf cleared by the buy (§4.3 event delivered the inscription)');
    await mineBlocks(buyerClient, 3);
    endStep();

    // ---------------------------------------------------------- STEP 6
    beginStep(6, 'Re-index after the sale; final ownership + consistency assertions');
    server.kill(); server = null;
    const tip2 = await provider.getBlockNumber();
    const scan2 = await runIndexerScan(dbPath, scan1.effectiveTo + 1, tip2, scan1.nextNumber);
    results.scan2 = scan2;
    verdict('scan 2 counters',
      scan2.counters.valid === 2 && scan2.counters.transfersApplied === 1 && scan2.counters.eventTransfersApplied === 1,
      `valid=${scan2.counters.valid} (the two deploys), EOA transfers applied=${scan2.counters.transfersApplied} (the deposit), event transfers applied=${scan2.counters.eventTransfersApplied} (the market delivery), effectiveTo=${scan2.effectiveTo}`);
    const srv2 = await startIndexerServer(dbPath);
    server = srv2.proc;
    const indexer2 = srv2.client;
    const after = await indexer2.getInscription(0);
    verdict('indexer owner == buyer', addrEq(after.owner, BUYER.address),
      `owner ${after.owner}; transfers: ${after.transfers.map((t) => `${t.via}:${t.from_addr}->${t.to_addr}`).join(' | ')}`);
    const depRec = await indexer2.getInscription(2);
    const negRec = await indexer2.getInscription(3);
    verdict('both deploys indexed as inscriptions',
      depRec.id === results.deployInscriptionId && negRec.id === results.negativeDeployInscriptionId &&
      depRec.json_op && depRec.json_op.tick === 'pocketmetro' && negRec.json_op && negRec.json_op.tick === 'foreignbind',
      `#2 = deploy ${depRec.id} (tick ${depRec.json_op && depRec.json_op.tick}), #3 = negative deploy ${negRec.id} (tick ${negRec.json_op && negRec.json_op.tick})`);

    // §9.2 validity is evaluated at the deploy's position in canonical
    // order (§11.1): reconstruct the app's owner at the deploy block
    // from the indexer's own transfer history.
    let ownerAtDeploy = after.initial_owner;
    for (const t of [...after.transfers].sort((a, b) => a.block - b.block || a.tx_index - b.tx_index)) {
      if (t.block <= results.deployBlock) ownerAtDeploy = t.to_addr;
    }
    const deployTx = await provider.getTransaction(results.deployInscriptionId);
    const deployParsed = inscriptions.parseDataUri(deployTx.data);
    const finalGood = inscriptions.validateDeployBinding({
      deployJson: deployParsed.jsonOp, parentParam: deployParsed.params.parent,
      appRecord: { id: after.id, mime: after.mime, owner: ownerAtDeploy }, deployer: CREATOR.address,
    });
    verdict('token deploy valid at its canonical position (§9.2/§11.1)',
      finalGood.valid === true && addrEq(ownerAtDeploy, CREATOR.address),
      `app owner at deploy block ${results.deployBlock}: ${ownerAtDeploy}; ${finalGood.checks.filter((c) => c.ok).length}/${finalGood.checks.length} checks ok`);
    const negTx = await provider.getTransaction(results.negativeDeployInscriptionId);
    const negParsed = inscriptions.parseDataUri(negTx.data);
    const foreignAfter = await indexer2.getInscription(1);
    const finalNeg = inscriptions.validateDeployBinding({
      deployJson: negParsed.jsonOp, parentParam: negParsed.params.parent,
      appRecord: { id: foreignAfter.id, mime: foreignAfter.mime, owner: foreignAfter.owner }, deployer: CREATOR.address,
    });
    verdict('negative deploy still void', finalNeg.valid === false,
      `failing: ${finalNeg.checks.filter((c) => !c.ok).map((c) => c.rule).join('; ')}`);

    const record = await registry.getApp(app.inscriptionId);
    verdict('registry record consistent',
      record !== null && record.registeredBy === CREATOR.address && record.latestVersion.contentHash === contentHash,
      `registeredBy ${record && record.registeredBy}, latest hash ${record && record.latestVersion.contentHash}`);
    const v2 = await registry.verifyApp(app.inscriptionId, indexer2);
    results.verifyAfterSale = v2;
    for (const c of v2.checks) console.log(`    [${c.status.toUpperCase()}] ${c.name}: ${c.detail}`);
    for (const w of v2.warnings) console.log(`    [WARNING] ${w}`);
    verdict('post-sale verifyApp', v2.verified === true && v2.warnings.length === 1,
      `verified=${v2.verified}; the single warning is the documented record/inscription divergence (record stayed with the registrant, inscription moved to the buyer)`);
    endStep();

    results.status = 'PASS';
    console.log('\nE2E JOURNEY: PASS — all steps verified (LOCAL SIMULATION)');
  } catch (e) {
    results.status = 'FAIL';
    results.failure = { step: currentStep ? currentStep.step : null, message: e.message };
    console.error(`\nE2E JOURNEY: FAIL at step ${currentStep ? currentStep.step : '?'} — ${e.message}`);
    process.exitCode = 1;
  } finally {
    if (server) server.kill();
    anvil.kill();
    results.finishedAt = new Date().toISOString();
    console.log('\n=== E2E RESULTS JSON ===');
    console.log(JSON.stringify(results, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
    if (process.env.E2E_OUT) fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(results, null, 2) + '\n');
    if (!process.env.E2E_KEEP) fs.rmSync(tmp, { recursive: true, force: true });
    else console.log(`kept temp dir: ${tmp}`);
  }
}

main();
