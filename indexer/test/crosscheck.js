// Cross-check the indexer's DB against Ordihood's public API, inscription
// by inscription. Strict fields (must match exactly): id (tx hash), block,
// tx_index, mime, size (= calldata bytes), creator, initial_owner, sha256.
// Owner is checked only where decidable: if every transfer event the API
// lists for the inscription falls inside a block range we actually
// scanned, our replayed owner must equal the API's current owner. Where
// the API shows transfers outside our ranges, a differing owner is
// expected and reported separately, never counted as a failure.
//
//   node test/crosscheck.js

const API = 'https://www.ordihood.art/api';
const DB_PATH = process.env.INDEXER_DB || new URL('../data/indexer.db', import.meta.url).pathname;
const { openDb } = await import('../src/db.js');
const db = openDb(DB_PATH);

const ranges = db.prepare('SELECT from_block, to_block FROM ranges').all();
const inRanges = (b) => ranges.some((r) => b >= r.from_block && b <= r.to_block);

const rows = db.prepare('SELECT * FROM inscriptions ORDER BY number').all();
console.log(`cross-checking ${rows.length} inscriptions against ${API} ...`);

let strictOk = 0, strictBad = [];
let ownerOk = 0, ownerExpected = 0, ownerBad = [];
for (const r of rows) {
  const res = await fetch(`${API}/inscriptions/${r.number}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) { strictBad.push(`#${r.number}: API HTTP ${res.status}`); continue; }
  const a = await res.json();
  const problems = [];
  if (a.id !== r.id) problems.push(`id ${r.id} != ${a.id}`);
  if (a.block !== r.block) problems.push(`block ${r.block} != ${a.block}`);
  if (a.tx_index !== r.tx_index) problems.push(`tx_index ${r.tx_index} != ${a.tx_index}`);
  if (a.mime !== r.mime) problems.push(`mime ${r.mime} != ${a.mime}`);
  if (a.size !== r.calldata_bytes) problems.push(`size ${r.calldata_bytes} != ${a.size}`);
  if (a.creator !== r.creator) problems.push(`creator ${r.creator} != ${a.creator}`);
  if (a.initial_owner !== r.initial_owner) problems.push(`initial_owner ${r.initial_owner} != ${a.initial_owner}`);
  if (a.sha !== r.sha256) problems.push(`sha ${r.sha256} != ${a.sha}`);
  if (problems.length) strictBad.push(`#${r.number}: ${problems.join('; ')}`);
  else strictOk++;

  const transferEvents = (a.events || []).filter((e) => e.type === 'transfer');
  const allInside = transferEvents.every((e) => inRanges(e.block));
  if (allInside) {
    if (a.owner === r.owner) ownerOk++;
    else ownerBad.push(`#${r.number}: our owner ${r.owner} != API ${a.owner} (all ${transferEvents.length} transfers inside scanned ranges)`);
  } else {
    ownerExpected++;
    if (a.owner === r.owner) ownerOk++; // coincidentally same (e.g. transferred back)
  }
}

console.log(`strict fields: ${strictOk}/${rows.length} match`);
for (const b of strictBad) console.log('  MISMATCH', b);
console.log(`owner: ${ownerOk} match, ${ownerExpected} differ-or-match with transfers outside scanned ranges (expected), ${ownerBad.length} unexplained mismatches`);
for (const b of ownerBad) console.log('  OWNER MISMATCH', b);
process.exit(strictBad.length || ownerBad.length ? 1 : 0);
