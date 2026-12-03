// PHASE B benchmarks — Anvil instance B on :8549 (instant automine, fresh state).
// Inclusion latency under instant mining + generation of ~250 inscription
// blocks + reference-indexer from-scratch sync timing (indexer driven via its
// library API — src/cli.js hard-rejects non-4663 chain IDs; NO indexer source
// files are modified). LOCAL SIMULATION. Writes results/phase-b.json.
import { writeFileSync } from 'node:fs';
import { signLegacyTx } from './signer.mjs';
import { Rpc } from '../../indexer/src/rpc.js';
import { openDb } from '../../indexer/src/db.js';
import { scanRange } from '../../indexer/src/indexer.js';
import { computeStats } from '../../indexer/src/stats.js';

const RPC = 'http://127.0.0.1:8549';
const MINT = '0x0000000000000000000000000000000000004663';
const KEY1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const ADDR0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ADDR1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const DB_PATH = new URL('../indexer-bench.db', import.meta.url).pathname;
let rpcId = 0;
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
  return j.result;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), p99: +q(0.99).toFixed(2), max: +s[s.length - 1].toFixed(2), mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
}
async function waitReceipt(hash, timeoutMs = 15000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    const rc = await rpc('eth_getTransactionReceipt', [hash]);
    if (rc) return rc;
    await sleep(10);
  }
  throw new Error('no receipt ' + hash);
}
const out = { phase: 'B', label: 'LOCAL SIMULATION', rpc: RPC, chainId: 31337, mining: 'instant automine (no --block-time)', startedAt: new Date().toISOString() };
const gasPrice = BigInt(await rpc('eth_gasPrice', []));

// ---------- Inclusion latency, instant mining ----------
console.log('--- Inclusion latency, instant mining (50 signed transfers) ---');
{
  let nonce = Number(await rpc('eth_getTransactionCount', [ADDR1, 'pending']));
  const walls = [], deltas = [];
  for (let i = 0; i < 50; i++) {
    const { raw, hash } = signLegacyTx({ privKey: KEY1, nonce: nonce++, gasPrice, gasLimit: 21000, to: ADDR0, value: 1n, chainId: 31337 });
    const submitBlock = Number(await rpc('eth_blockNumber', []));
    const t0 = performance.now();
    await rpc('eth_sendRawTransaction', [raw]);
    const rc = await waitReceipt(hash);
    walls.push(performance.now() - t0);
    deltas.push(Number(rc.blockNumber) - submitBlock);
  }
  out.inclusionInstant = { wallMs: stats(walls), blockDelta: stats(deltas) };
  console.log(JSON.stringify(out.inclusionInstant));
}

// ---------- Generate ~250 inscription blocks ----------
console.log('--- Generating 250 inscription blocks ---');
{
  let nonce = Number(await rpc('eth_getTransactionCount', [ADDR1, 'pending']));
  const startBlock = Number(await rpc('eth_blockNumber', []));
  const t0 = performance.now();
  let sent = 0;
  for (let i = 0; i < 250; i++) {
    const payload = `data:text/html,<h1>RTBNXH benchmark inscription ${i}</h1><p>unique-${i}-${Date.now()}</p>`;
    const { raw, hash } = signLegacyTx({ privKey: KEY1, nonce: nonce++, gasPrice, gasLimit: 200000, to: MINT, value: 0n, data: '0x' + Buffer.from(payload, 'utf8').toString('hex'), chainId: 31337 });
    await rpc('eth_sendRawTransaction', [raw]);
    await waitReceipt(hash);
    sent++;
  }
  const genSec = (performance.now() - t0) / 1000;
  const head = Number(await rpc('eth_blockNumber', []));
  out.inscriptionGeneration = { inscriptionsSent: sent, blocksProduced: head - startBlock, generationSeconds: +genSec.toFixed(1), headBlock: head };
  console.log(JSON.stringify(out.inscriptionGeneration));

  // ---------- Indexer from-scratch sync ----------
  console.log('--- Indexer sync (library API, fresh DB) ---');
  const idxRpc = new Rpc(RPC);
  const db = openDb(DB_PATH);
  const t1 = performance.now();
  const res = await scanRange({ rpc: idxRpc, db, from: 0, to: head, startNumber: 0, note: 'benchmark phase B', log: () => {} });
  const syncSec = (performance.now() - t1) / 1000;
  const st = computeStats(db);
  const c = res.counters;
  out.indexerSync = {
    seconds: +syncSec.toFixed(2),
    blocksScanned: c.blocks, txsScanned: c.txs,
    blocksPerSec: +(c.blocks / syncSec).toFixed(1),
    txsPerSec: +(c.txs / syncSec).toFixed(1),
    candidates: c.candidates, valid: c.valid, duplicates: c.duplicates, malformed: c.malformed,
    statsValidInscriptions: st.valid, statsDistinctOwners: st.distinct_owners,
    method: 'scanRange() library call from indexer/src/indexer.js (unmodified sources); cli.js not used — it hard-rejects chain IDs other than 4663',
  };
  console.log(JSON.stringify(out.indexerSync));
  db.close();
}
out.finishedAt = new Date().toISOString();
writeFileSync(new URL('../results/phase-b.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('PHASE B DONE');
