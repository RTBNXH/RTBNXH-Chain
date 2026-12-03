// PHASE B2 (supplementary) — indexer sync over the DENSE Phase A chain
// (7,660 txs in ~320 blocks, incl. 500- and ~1,400-tx blocks) for a
// high-tx-density sync data point. Fresh DB, library API, unmodified sources.
import { writeFileSync } from 'node:fs';
import { Rpc } from '../../indexer/src/rpc.js';
import { openDb } from '../../indexer/src/db.js';
import { scanRange } from '../../indexer/src/indexer.js';

const RPC = 'http://127.0.0.1:8549';
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
}
const head = Number(await rpc('eth_blockNumber', []));
const db = openDb(new URL('../indexer-bench-dense.db', import.meta.url).pathname);
const t0 = performance.now();
const res = await scanRange({ rpc: new Rpc(RPC), db, from: 0, to: head, startNumber: 0, note: 'benchmark phase B2 dense', log: () => {} });
const sec = (performance.now() - t0) / 1000;
const c = res.counters;
const out = { phase: 'B2-dense', label: 'LOCAL SIMULATION', headBlock: head, seconds: +sec.toFixed(2), blocksScanned: c.blocks, txsScanned: c.txs, blocksPerSec: +(c.blocks / sec).toFixed(1), txsPerSec: +(c.txs / sec).toFixed(1), candidates: c.candidates, valid: c.valid, duplicates: c.duplicates, malformed: c.malformed };
console.log(JSON.stringify(out));
writeFileSync(new URL('../results/phase-b2-indexer-dense.json', import.meta.url), JSON.stringify(out, null, 2));
db.close();
