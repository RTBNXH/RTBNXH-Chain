// PHASE A benchmarks — Anvil instance A on :8549 (block time 1s), chain 31337.
// LOCAL SIMULATION. Writes results/phase-a.json.
import { writeFileSync } from 'node:fs';
import { statSync } from 'node:fs';
import { signLegacyTx } from './signer.mjs';

const RPC = 'http://127.0.0.1:8549';
const RPC8547 = 'http://127.0.0.1:8547';
const TOKEN = '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707';
const TOKEN_DEPLOY_TX = '0xaddff9073f2dd537d0a3c174c88c6a47280f4850db6eb4c8387c161247f44d46';
const MINT = '0x0000000000000000000000000000000000004663';
const STATE_FILE = new URL('../state-a/anvil-state.json', import.meta.url).pathname;
const KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
  '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6',
];
const ADDR = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65', '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9', '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f', '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
];
// Self-check: every key must derive its listed address (guards against a
// misremembered key silently skewing throughput results).
import { privToAddress } from './signer.mjs';
for (let i = 0; i < 10; i++) {
  const d = privToAddress(KEYS[i]);
  if (d !== ADDR[i].toLowerCase()) throw new Error(`key/address mismatch at ${i}: ${d} vs ${ADDR[i]}`);
}
let rpcId = 0;
async function rpc(method, params, base = RPC) {
  const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
  return j.result;
}
async function rpcBatch(calls, base = RPC) {
  const body = calls.map(([method, params]) => ({ jsonrpc: '2.0', id: ++rpcId, method, params }));
  const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  return j.map((x) => x.result);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), p99: +q(0.99).toFixed(2), max: +s[s.length - 1].toFixed(2), mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
}
async function blockTxTotal(from, to) {
  let total = 0;
  for (let b = from; b <= to; b += 200) {
    const calls = [];
    for (let i = b; i <= Math.min(to, b + 199); i++) calls.push(['eth_getBlockTransactionCountByNumber', ['0x' + i.toString(16)]]);
    const res = await rpcBatch(calls);
    for (const c of res) total += Number(c);
  }
  return total;
}
async function checkpoint(label, cumFromBlock) {
  await sleep(6000); // let the 5s state dump land
  const head = Number(await rpc('eth_blockNumber', []));
  const txs = await blockTxTotal(0, head);
  let bytes = null;
  try { bytes = statSync(STATE_FILE).size; } catch { bytes = null; }
  return { label, headBlock: head, totalTxsOnChain: txs, stateFileBytes: bytes };
}
async function waitReceipt(hash, timeoutMs = 30000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    const rc = await rpc('eth_getTransactionReceipt', [hash]);
    if (rc) return { receipt: rc, wallMs: performance.now() - t0 };
    await sleep(25);
  }
  throw new Error('no receipt for ' + hash);
}

const out = { phase: 'A', label: 'LOCAL SIMULATION', rpc: RPC, chainId: 31337, blockTimeSec: 1, startedAt: new Date().toISOString() };
const gasPrice = BigInt(await rpc('eth_gasPrice', []));
out.gasPriceWei = gasPrice.toString();
const blk1 = await rpc('eth_getBlockByNumber', ['0x1', false]);
out.blockGasLimit = Number(blk1.gasLimit);
console.log('gasPrice', gasPrice.toString(), 'blockGasLimit', out.blockGasLimit);

// ---------- 1. RPC latency ----------
console.log('--- RPC latency (200 samples each, sequential) ---');
const totalSupplyCall = { to: TOKEN, data: '0x18160ddd' };
const methods = {
  eth_blockNumber: () => rpc('eth_blockNumber', []),
  eth_getBalance: () => rpc('eth_getBalance', [ADDR[1], 'latest']),
  eth_call_totalSupply: () => rpc('eth_call', [totalSupplyCall, 'latest']),
  eth_getTransactionReceipt: () => rpc('eth_getTransactionReceipt', [TOKEN_DEPLOY_TX]),
};
out.rpcLatency = {};
for (const [name, fn] of Object.entries(methods)) {
  for (let i = 0; i < 20; i++) await fn(); // warm-up
  const samples = [];
  for (let i = 0; i < 200; i++) { const t = performance.now(); await fn(); samples.push(performance.now() - t); }
  out.rpcLatency[name] = stats(samples);
  console.log(name, JSON.stringify(out.rpcLatency[name]));
}
// light read-only comparison probe on the shared 8547 instance (50 x eth_blockNumber)
try {
  const samples = [];
  for (let i = 0; i < 50; i++) { const t = performance.now(); await rpc('eth_blockNumber', [], RPC8547); samples.push(performance.now() - t); }
  out.rpcLatency8547ReadOnly = { eth_blockNumber: stats(samples) };
  console.log('8547 eth_blockNumber', JSON.stringify(out.rpcLatency8547ReadOnly.eth_blockNumber));
} catch (e) { out.rpcLatency8547ReadOnly = { error: String(e) }; }

// ---------- 2. Inclusion latency @ 1s ----------
console.log('--- Inclusion latency @1s (50 signed transfers, sequential) ---');
{
  let nonce = Number(await rpc('eth_getTransactionCount', [ADDR[1], 'pending']));
  const walls = [], blockDeltas = [];
  for (let i = 0; i < 50; i++) {
    const { raw, hash } = signLegacyTx({ privKey: KEYS[1], nonce: nonce++, gasPrice, gasLimit: 21000, to: ADDR[0], value: 1n, chainId: 31337 });
    const submitBlock = Number(await rpc('eth_blockNumber', []));
    const t0 = performance.now();
    await rpc('eth_sendRawTransaction', [raw]);
    const { receipt, wallMs } = await waitReceipt(hash);
    walls.push(wallMs); blockDeltas.push(Number(receipt.blockNumber) - submitBlock);
  }
  out.inclusion1s = { wallMs: stats(walls), blockDelta: stats(blockDeltas) };
  console.log(JSON.stringify(out.inclusion1s));
}

// ---------- 4. Inscription cost curve ----------
console.log('--- Inscription cost curve ---');
{
  let nonce = Number(await rpc('eth_getTransactionCount', [ADDR[2], 'pending']));
  out.inscriptionCost = [];
  for (const size of [1024, 16384, 32768, 65536]) {
    const data = '0x' + '61'.repeat(size);
    const { raw, hash } = signLegacyTx({ privKey: KEYS[2], nonce: nonce++, gasPrice, gasLimit: 4000000, to: MINT, value: 0n, data, chainId: 31337 });
    await rpc('eth_sendRawTransaction', [raw]);
    const { receipt } = await waitReceipt(hash);
    const row = { payloadBytes: size, gasUsed: Number(receipt.gasUsed), txHash: hash, block: Number(receipt.blockNumber) };
    out.inscriptionCost.push(row);
    console.log(JSON.stringify(row));
  }
}
out.checkpoints = [];
out.checkpoints.push(await checkpoint('after genesis+latency+inclusion+inscriptions', 0));

// ---------- 3a. Sign rate ----------
console.log('--- Client sign rate (pure-JS signer, 300 signs) ---');
{
  const t0 = performance.now();
  for (let i = 0; i < 300; i++) signLegacyTx({ privKey: KEYS[3], nonce: i, gasPrice, gasLimit: 21000, to: ADDR[0], value: 1n, chainId: 31337 });
  const dt = (performance.now() - t0) / 1000;
  out.signRate = { signs: 300, seconds: +dt.toFixed(2), signsPerSec: +(300 / dt).toFixed(1), msPerSign: +(dt * 1000 / 300).toFixed(2) };
  console.log(JSON.stringify(out.signRate));
}

// ---------- 3b. Burst: 500 pre-signed, submitted as fast as possible ----------
console.log('--- Burst 500 ---');
{
  const acct = 4;
  let nonce = Number(await rpc('eth_getTransactionCount', [ADDR[acct], 'pending']));
  const txs = [];
  for (let i = 0; i < 500; i++) txs.push(signLegacyTx({ privKey: KEYS[acct], nonce: nonce++, gasPrice, gasLimit: 21000, to: ADDR[0], value: 1n, chainId: 31337 }));
  const startBlock = Number(await rpc('eth_blockNumber', []));
  const t0 = performance.now();
  let errors = 0;
  await Promise.all(txs.map(async (t) => { try { await rpc('eth_sendRawTransaction', [t.raw]); } catch { errors++; } }));
  const submitMs = performance.now() - t0;
  // wait until all mined
  let mined = 0; const deadline = performance.now() + 120000;
  while (performance.now() < deadline) {
    const head = Number(await rpc('eth_blockNumber', []));
    mined = await blockTxTotal(startBlock + 1, head);
    if (mined >= 500 - errors) break;
    await sleep(500);
  }
  const head = Number(await rpc('eth_blockNumber', []));
  let maxInBlock = 0;
  for (let b = startBlock + 1; b <= head; b++) { const c = Number(await rpc('eth_getBlockTransactionCountByNumber', ['0x' + b.toString(16)])); if (c > maxInBlock) maxInBlock = c; }
  out.burst500 = { submitted: 500, sendErrors: errors, submitWallMs: +submitMs.toFixed(0), submitRatePerSec: +(500 / (submitMs / 1000)).toFixed(1), minedCounted: mined, blocksUsed: head - startBlock, maxTxsInOneBlock: maxInBlock };
  console.log(JSON.stringify(out.burst500));
}

// ---------- 3c. Sustained 60s sign+send ----------
console.log('--- Sustained 60s sign+send (9 accounts) ---');
{
  const accts = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const nonces = {};
  for (const a of accts) nonces[a] = Number(await rpc('eth_getTransactionCount', [ADDR[a], 'pending']));
  const startBlock = Number(await rpc('eth_blockNumber', []));
  const t0 = performance.now();
  let submitted = 0, errors = 0, round = 0;
  const inflight = [];
  while (performance.now() - t0 < 60000) {
    const a = accts[round++ % accts.length];
    const { raw } = signLegacyTx({ privKey: KEYS[a], nonce: nonces[a]++, gasPrice, gasLimit: 21000, to: ADDR[0], value: 1n, chainId: 31337 });
    inflight.push(rpc('eth_sendRawTransaction', [raw]).then(() => submitted++).catch(() => errors++));
    if (inflight.length >= 200) { await Promise.race(inflight.splice(0, inflight.length)); }
  }
  await Promise.allSettled(inflight);
  const submitSeconds = (performance.now() - t0) / 1000;
  // drain: wait until mined == submitted or 60s timeout
  let mined = 0; const deadline = performance.now() + 60000;
  while (performance.now() < deadline) {
    const head = Number(await rpc('eth_blockNumber', []));
    mined = await blockTxTotal(startBlock + 1, head);
    if (mined >= submitted) break;
    await sleep(1000);
  }
  const head = Number(await rpc('eth_blockNumber', []));
  out.sustained60s = { windowSec: +submitSeconds.toFixed(1), submitted, sendErrors: errors, minedCounted: mined, blocksInWindow: head - startBlock, achievedMinedTps: +(mined / submitSeconds).toFixed(1), submittedTps: +(submitted / submitSeconds).toFixed(1) };
  console.log(JSON.stringify(out.sustained60s));
}
out.checkpoints.push(await checkpoint('after burst+sustained', 0));
out.finishedAt = new Date().toISOString();
writeFileSync(new URL('../results/phase-a.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('PHASE A DONE');
