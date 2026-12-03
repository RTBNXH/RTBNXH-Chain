// End-to-end namespace test against real local chains (Anvil):
//
//   A. Chain 31337 under the RTBNXH spec namespace: creates via the
//      mint-address exception, an oversize create (rejected, §3.5), an
//      allowlist violation (rejected, §3.6), a non-base64 image
//      (rejected, §3.2), a duplicate create, an EOA transfer, and a
//      full escrow-market sale whose delivery is the REAL
//      InscriptionMarket contract emitting rtbnxh_protocol_Transfer —
//      the indexer must apply it via the event path (§4.3).
//
//   B. The same shape of activity on chain 4663 under the Ordihood
//      namespace: the oversize create is INDEXED (measurement mode),
//      and the market's rtbnxh-named event is NOT honored (D1: each
//      chain is indexed under its own event name only).
//
//   node test/local-chain.js      (requires foundry's anvil)

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Rpc } from '../src/rpc.js';
import { openDb } from '../src/db.js';
import { scanRange } from '../src/indexer.js';
import { chainProfile } from '../src/chains.js';
import { keccak256Hex } from '../src/keccak.js';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label); }
};
const eq = (a, b, label) => ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const ANVIL = join(process.env.HOME, '.foundry', 'bin', 'anvil');
const MARKET = JSON.parse(readFileSync(
  new URL('../../contracts/market/artifacts/src/InscriptionMarket.sol/InscriptionMarket.json', import.meta.url),
  'utf8'));

const dataHex = (s) => '0x' + Buffer.from(s, 'utf8').toString('hex');
const uintWord = (n) => BigInt(n).toString(16).padStart(64, '0');
const addrWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const selector = (sig) => keccak256Hex(sig).slice(0, 10);
const ZERO32 = '0'.repeat(64);
const ZERO_ADDR = '0x' + '0'.repeat(40);

async function startAnvil(port, chainId) {
  const proc = spawn(ANVIL, ['--port', String(port), '--chain-id', String(chainId), '--silent'],
    { stdio: 'ignore' });
  const rpc = new Rpc(`http://127.0.0.1:${port}`, { batchSize: 50, concurrency: 2 });
  for (let i = 0; i < 100; i++) {
    try {
      const cid = await rpc.call('eth_chainId', []);
      if (parseInt(cid, 16) === chainId) return { proc, rpc };
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`anvil on :${port} never came up`);
}

async function send(rpc, tx) {
  const hash = await rpc.call('eth_sendTransaction', [tx]);
  for (let i = 0; i < 50; i++) {
    const r = await rpc.call('eth_getTransactionReceipt', [hash]);
    if (r) {
      if (r.status !== '0x1') throw new Error(`tx ${hash} reverted`);
      return { hash: hash.toLowerCase(), receipt: r };
    }
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`no receipt for ${hash}`);
}

async function deployMarket(rpc, from, treasury) {
  const { receipt } = await send(rpc, {
    from, data: MARKET.bytecode + addrWord(treasury),
  });
  return receipt.contractAddress.toLowerCase();
}

async function marketSale(rpc, { market, seller, buyer, id, price }) {
  await send(rpc, { from: seller, to: market, data: id }); // §4.2 deposit (fallback)
  const listData = selector('list(bytes32,uint256,bytes32,uint16,address)') +
    id.slice(2) + uintWord(price) + ZERO32 + uintWord(0) + addrWord(ZERO_ADDR);
  await send(rpc, { from: seller, to: market, data: listData });
  const buyData = selector('buy(uint256)') + uintWord(1);
  await send(rpc, { from: buyer, to: market, data: buyData, value: '0x' + BigInt(price).toString(16) });
}

async function mine(rpc, from, n) {
  for (let i = 0; i < n; i++) await send(rpc, { from, to: from, value: '0x0' });
}
const tip = async (rpc) => parseInt(await rpc.call('eth_blockNumber', []), 16);

// ---------------------------------------------------------------- A: 31337
console.log('— RTBNXH namespace on local chain 31337 —');
{
  const { proc, rpc } = await startAnvil(8571, 31337);
  try {
    const [A0, A1, A2, A3] = (await rpc.call('eth_accounts', [])).map((a) => a.toLowerCase());
    const MINT = chainProfile(31337).mintAddress;
    const db = openDb(join(mkdtempSync(join(tmpdir(), 'idx-rt-')), 'i.db'));

    const market = await deployMarket(rpc, A0, A0);
    const appUri = 'data:text/html;name=Test%20App,<!doctype html><title>t</title><p>hi</p>';
    const app = await send(rpc, { from: A1, to: MINT, data: dataHex(appUri) });
    const note = await send(rpc, { from: A1, to: A3, data: dataHex('data:text/plain,Hello RTBNXH') });
    await send(rpc, { from: A1, to: MINT, data: dataHex('data:text/plain,' + 'a'.repeat(70000)) });
    await send(rpc, { from: A2, to: MINT, data: dataHex('data:application/pdf;base64,JVBERi0xLjQ=') });
    await send(rpc, { from: A2, to: MINT, data: dataHex('data:image/png,iVBORw0KGgoAAAANSUhEUg==') });
    await send(rpc, { from: A1, to: MINT, data: dataHex(appUri) }); // exact duplicate
    await marketSale(rpc, { market, seller: A1, buyer: A2, id: app.hash, price: 1000 });
    await send(rpc, { from: A3, to: A2, data: note.hash }); // EOA transfer of the note
    await mine(rpc, A0, 3);

    const res = await scanRange({ rpc, db, from: 0, to: await tip(rpc), startNumber: 0, note: 'rtbnxh e2e', log: () => {} });
    eq(res.counters.valid, 2, 'exactly 2 valid inscriptions');
    eq(res.counters.duplicates, 1, 'duplicate create recorded');
    eq(res.counters.oversize, 1, 'oversize create counted');
    eq(res.counters.disallowed, 2, 'allowlist + base64 violations counted');
    eq(res.counters.transfersApplied, 2, 'two EOA transfers applied (deposit + note)');
    eq(res.counters.eventTransfersApplied, 1, 'market delivery applied via the rtbnxh event');

    const rows = db.prepare('SELECT * FROM inscriptions ORDER BY number').all();
    eq(rows.length, 2, 'DB holds 2 inscriptions');
    eq(rows[0].id, app.hash, '#0 is the app inscription');
    eq(rows[0].creator, A1, '#0 creator is the creating sender');
    eq(rows[0].initial_owner, A1, '#0 first owner via the mint-address exception');
    eq(rows[0].owner, A2, '#0 final owner is the market buyer');
    eq(rows[0].name, 'Test App', '#0 in-band name recorded');
    eq(rows[0].transfer_count, 2, '#0 moved twice (deposit + delivery)');
    eq(rows[1].id, note.hash, '#1 is the note');
    eq(rows[1].owner, A2, '#1 final owner after the EOA transfer');

    const trs = db.prepare('SELECT via, from_addr, to_addr FROM transfers WHERE number = 0 ORDER BY id').all();
    eq(trs.map((t) => t.via).join(','), 'eoa,event', '#0 transfer path: EOA deposit, then contract event');
    eq(trs[1].from_addr, market, 'event transfer is emitted by the market contract');
    eq(trs[1].to_addr, A2, 'event transfer delivers to the buyer');

    const rej = db.prepare('SELECT reason FROM rejected ORDER BY id').all().map((r) => r.reason);
    ok(rej.some((r) => r.includes('oversize') && r.includes('65536')), 'oversize rejection recorded with the §3.5 reason');
    ok(rej.some((r) => r.includes('allowlist')), 'allowlist rejection recorded with the §3.6 reason');
    ok(rej.some((r) => r.includes('base64')), 'base64 rejection recorded with the §3.2 reason');
    const dup = db.prepare('SELECT dup_of_number FROM duplicates').all();
    eq(dup.length === 1 && dup[0].dup_of_number, 0, 'duplicate points at #0');
    const range = db.prepare('SELECT complete FROM ranges').get();
    eq(range.complete, 1, 'range marked complete');
    ok(db.prepare('SELECT COUNT(*) AS n FROM blocks').get().n > 0, 'block hashes recorded');

    // A database stamped for one chain refuses another chain's profile.
    let refused = false;
    try { await scanRange({ rpc, db, from: 0, to: 1, startNumber: 0, profile: chainProfile(4663), log: () => {} }); }
    catch { refused = true; }
    ok(refused, 'chain-meta guard refuses to extend a 31337 DB under 4663 rules');
  } finally { proc.kill(); }
}

// ---------------------------------------------------------------- B: 4663
console.log('— Ordihood namespace on chain 4663 (contrast) —');
{
  const { proc, rpc } = await startAnvil(8572, 4663);
  try {
    const [A0, A1, A2] = (await rpc.call('eth_accounts', [])).map((a) => a.toLowerCase());
    const MINT = chainProfile(4663).mintAddress;
    const db = openDb(join(mkdtempSync(join(tmpdir(), 'idx-or-')), 'i.db'));

    const market = await deployMarket(rpc, A0, A0);
    const big = await send(rpc, { from: A1, to: MINT, data: dataHex('data:text/plain,' + 'a'.repeat(70000)) });
    const appUri = 'data:text/html,<!doctype html><title>t</title>';
    const app = await send(rpc, { from: A1, to: MINT, data: dataHex(appUri) });
    await marketSale(rpc, { market, seller: A1, buyer: A2, id: app.hash, price: 1000 });
    await mine(rpc, A0, 3);

    const res = await scanRange({ rpc, db, from: 0, to: await tip(rpc), startNumber: 0, note: 'ordihood contrast', log: () => {} });
    eq(res.counters.valid, 2, 'ordihood indexes BOTH creates, including the 70,000-byte one (measurement mode)');
    eq(res.counters.oversize, 0, 'no oversize rejections under ordihood rules');
    eq(res.counters.eventTransfersApplied, 0, 'the rtbnxh-named market event is NOT honored on 4663');
    const rows = db.prepare('SELECT * FROM inscriptions ORDER BY number').all();
    eq(rows[0].id, big.hash, '#0 is the oversize create (valid on 4663)');
    eq(rows[1].owner, market, 'app stays with the market: its rtbnxh event does not move it under ordihood rules');
  } finally { proc.kill(); }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
