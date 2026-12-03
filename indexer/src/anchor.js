// Anchor resolver for sampled scan windows.
//
// Canonical inscription numbers are only defined by counting from the
// protocol genesis block. For a later sample window we seed the counter
// with the number of the first inscription at or after the window start.
// That single number is resolved here against Ordihood's public API
// (binary search over /api/inscriptions/:n — block numbers are monotonic
// in inscription numbers). The API is used ONLY for this seed and for
// later cross-checks; all indexed state comes from the chain via RPC.
//
//   node src/anchor.js --from 53882900
//   -> { "startNumber": 6988, "anchor": {...}, "prev": {...} }

const API = 'https://www.ordihood.art/api';

async function getJson(path) {
  const r = await fetch(API + path, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

const i = process.argv.indexOf('--from');
const from = parseInt(process.argv[i + 1], 10);
if (!Number.isFinite(from)) {
  console.error('usage: anchor --from <block>');
  process.exit(2);
}

const stats = await getJson('/stats');
const total = stats.total;
const cache = new Map();
async function blockOf(n) {
  if (!cache.has(n)) {
    const it = await getJson(`/inscriptions/${n}`);
    cache.set(n, { number: it.number, block: it.block, id: it.id });
  }
  return cache.get(n);
}

// smallest N with block(N) >= from
let lo = 0, hi = total - 1, ans = null;
while (lo <= hi) {
  const mid = (lo + hi) >> 1;
  const b = (await blockOf(mid)).block;
  if (b >= from) { ans = mid; hi = mid - 1; } else lo = mid + 1;
}
if (ans === null) {
  console.log(JSON.stringify({ error: 'no inscription at or after that block', total }));
  process.exit(0);
}
const anchor = await blockOf(ans);
const prev = ans > 0 ? await blockOf(ans - 1) : null;
console.log(JSON.stringify({
  from_block: from,
  startNumber: ans,
  anchor,
  prev,
  prev_before_window: prev ? prev.block < from : true,
}, null, 2));
