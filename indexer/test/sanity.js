// Sanity checks, two layers:
//  1. Pure-function tests: Keccak-256 vectors, data-URI parsing, transfer-id
//     extraction (these run anywhere, no DB or network needed).
//  2. DB reconciliation (when data/indexer.db exists): per-range counts
//     reconcile (candidates = valid + duplicates + rejected), numbers are
//     contiguous from each range's seeded start, SHA-256s are unique, and
//     ownership is independently REPLAYED from initial owners + the
//     transfers table and compared with the stored current owner of every
//     inscription (this re-derivation is the rule-engine check).
//
//   node test/sanity.js

import { keccak256Hex } from '../src/keccak.js';
import {
  TRANSFER_TOPIC,
  parseDataUri,
  transferIds,
  hexToBuffer,
} from '../src/protocol.js';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label); }
};
const eq = (a, b, label) => ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

console.log('— Keccak-256 vectors —');
eq(keccak256Hex(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470', 'keccak256("")');
eq(
  keccak256Hex('Transfer(address,address,uint256)'),
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
  'keccak256(ERC20 Transfer signature)'
);
console.log('  ordihood_protocol_Transfer topic =', TRANSFER_TOPIC);

console.log('— data-URI parsing —');
{
  const p = parseDataUri(Buffer.from('data:text/plain,Hello%20World', 'utf8'));
  eq(p.mime, 'text/plain', 'plain mime');
  eq(p.content.toString('utf8'), 'Hello World', 'percent-decoded content');
  eq(p.kind, 'text', 'kind text');
  eq(p.base64, false, 'not base64');
}
{
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const uri = 'data:image/png;base64,' + png.toString('base64');
  const p = parseDataUri(Buffer.from(uri, 'utf8'));
  eq(p.kind, 'image', 'kind image');
  ok(p.content.equals(png), 'base64 content round-trips');
}
{
  const p = parseDataUri(Buffer.from(
    'data:application/json,{"p":"ordihood","op":"meta","items":[]}', 'utf8'));
  eq(p.jsonOp?.op, 'meta', 'JSON op detected');
  eq(p.kind, 'json', 'kind json');
}
{
  const p = parseDataUri(Buffer.from(
    'data:image/svg+xml;name=Foo%20Bar;parent=0xabc;traits=Eyes:Blue,<svg/>', 'utf8'));
  eq(p.params.name, 'Foo Bar', 'name param decoded');
  eq(p.params.parent, '0xabc', 'parent param');
  eq(p.kind, 'svg', 'kind svg');
}
{
  const bad = parseDataUri(Buffer.from('data:image/png;base64,!!!nope!!!', 'utf8'));
  ok(bad && bad.malformed, 'invalid base64 is malformed, not an inscription');
  eq(parseDataUri(Buffer.from('0xdeadbeef', 'utf8')), null, 'non-data input -> null');
  const html = parseDataUri(Buffer.from('data:text/html,<b>hi</b>', 'utf8'));
  eq(html.kind, 'html', 'kind html');
}

console.log('— transfer id extraction —');
{
  const id = 'ab'.repeat(32);
  eq(transferIds(hexToBuffer('0x' + id)).length, 1, 'single id');
  eq(transferIds(hexToBuffer('0x' + id + id)).length, 2, 'bulk two ids');
  eq(transferIds(hexToBuffer('0x' + id + 'ff')), null, '33 bytes -> null');
  eq(transferIds(hexToBuffer('0x')), null, 'empty -> null');
}

console.log('— DB reconciliation —');
const DB_PATH = process.env.INDEXER_DB || new URL('../data/indexer.db', import.meta.url).pathname;
let haveDb = true;
try { await import('node:fs').then((fs) => { if (!fs.existsSync(DB_PATH)) haveDb = false; }); } catch { haveDb = false; }
if (!haveDb) {
  console.log('  (no DB yet — skipping; run a scan first)');
} else {
  const { openDb } = await import('../src/db.js');
  const db = openDb(DB_PATH);
  const ranges = db.prepare('SELECT * FROM ranges ORDER BY from_block').all();
  for (const r of ranges) {
    const rej = db.prepare('SELECT COUNT(*) AS n FROM rejected WHERE range_id = ?').get(r.id).n;
    eq(r.candidates, r.valid + r.duplicates + rej,
      `range ${r.id} [${r.from_block}..${r.to_block}]: candidates = valid + duplicates + rejected`);
    const malformed = db.prepare(
      "SELECT COUNT(*) AS n FROM rejected WHERE range_id = ? AND reason LIKE 'malformed:%'").get(r.id).n;
    eq(r.malformed, malformed, `range ${r.id}: malformed counter matches rejected rows`);
    const nums = db.prepare(
      'SELECT number FROM inscriptions WHERE range_id = ? ORDER BY number').all(r.id).map((x) => x.number);
    let contiguous = nums.length === r.valid;
    for (let i = 0; i < nums.length; i++) if (nums[i] !== r.start_number + i) contiguous = false;
    ok(contiguous, `range ${r.id}: numbers contiguous from seed ${r.start_number} (${nums.length} inscriptions)`);
  }
  const dupSha = db.prepare(
    'SELECT COUNT(*) AS n FROM (SELECT sha256 FROM inscriptions GROUP BY sha256 HAVING COUNT(*) > 1)').get().n;
  eq(dupSha, 0, 'no duplicate SHA-256 among valid inscriptions');
  const dupCross = db.prepare(
    'SELECT COUNT(*) AS n FROM duplicates d JOIN inscriptions i ON i.sha256 = d.sha256 AND i.number = d.dup_of_number').get().n;
  const dupTotal = db.prepare('SELECT COUNT(*) AS n FROM duplicates').get().n;
  eq(dupCross, dupTotal, 'every duplicate points at the valid inscription with the same hash');

  // Independent ownership replay.
  const ins = db.prepare('SELECT number, initial_owner, owner, transfer_count FROM inscriptions').all();
  const trs = db.prepare(
    'SELECT * FROM transfers ORDER BY block, tx_index, COALESCE(log_index, -1), id').all();
  const state = new Map(ins.map((r) => [r.number, r.initial_owner]));
  const counts = new Map();
  let chainOk = true;
  for (const t of trs) {
    if (state.get(t.number) !== t.from_addr) {
      chainOk = false;
      console.log(`    replay break at transfer ${t.id}: #${t.number} from ${t.from_addr}, replay owner ${state.get(t.number)}`);
      break;
    }
    state.set(t.number, t.to_addr);
    counts.set(t.number, (counts.get(t.number) || 0) + 1);
  }
  ok(chainOk, 'transfer chain: every transfer is sent by the then-current owner');
  let ownersOk = true, countsOk = true;
  for (const r of ins) {
    if (state.get(r.number) !== r.owner) ownersOk = false;
    if ((counts.get(r.number) || 0) !== r.transfer_count) countsOk = false;
  }
  ok(ownersOk, 'replayed final owners match stored owners for all inscriptions');
  ok(countsOk, 'stored transfer_count matches transfers table for all inscriptions');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
