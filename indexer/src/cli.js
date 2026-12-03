// CLI: scan | serve | stats
//   node src/cli.js scan --from 50179580 --to 50312500 --start-number 0 --note "genesis"
//   node src/cli.js scan --chain 31337 --from 0 --to 200 --start-number 0 --note "local"
//   node src/cli.js serve --port 8463
//   node src/cli.js stats
//
// Chain selection: --chain <id> (or INDEXER_CHAIN). The rule namespace
// defaults by chain (4663 -> ordihood reference rules; anything else ->
// the RTBNXH spec) and can be forced with --rules ordihood|rtbnxh.
// RPC: --rpc <url>, INDEXER_RPC, or (legacy) RHC_RPC; a per-chain
// default applies when none is given (4663: the public Robinhood Chain
// RPC; 31337: http://127.0.0.1:8545; 782694: none yet — pass --rpc).
// DB: --db <path> or INDEXER_DB; default data/indexer.db for 4663,
// data/indexer-<chainId>.db for other chains. A database stamped for
// one chain/namespace refuses service for another.

import { Rpc } from './rpc.js';
import { openDb, readChainMeta } from './db.js';
import { scanRange } from './indexer.js';
import { computeStats } from './stats.js';
import { serve } from './server.js';
import { chainProfile, defaultRpcUrl, ORDIHOOD_CHAIN_ID } from './chains.js';

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : dflt;
}

const cmd = process.argv[2];
const chainId = parseInt(arg('chain', process.env.INDEXER_CHAIN || String(ORDIHOOD_CHAIN_ID)), 10);
const rules = arg('rules', process.env.INDEXER_RULES || null);
const profile = chainProfile(chainId, rules);
const RPC_URL =
  arg('rpc', null) || process.env.INDEXER_RPC || process.env.RHC_RPC || defaultRpcUrl(chainId);
const DB_PATH =
  arg('db', null) ||
  process.env.INDEXER_DB ||
  new URL(
    chainId === ORDIHOOD_CHAIN_ID ? '../data/indexer.db' : `../data/indexer-${chainId}.db`,
    import.meta.url
  ).pathname;

if (cmd === 'scan') {
  const from = parseInt(arg('from'), 10);
  const to = parseInt(arg('to'), 10);
  const startNumber = parseInt(arg('start-number', '0'), 10);
  const note = arg('note', '');
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    console.error('usage: scan --from <block> --to <block> --start-number <n> [--note <text>]');
    process.exit(2);
  }
  if (!RPC_URL) {
    console.error(`no RPC URL for chain ${chainId} — pass --rpc <url> or set INDEXER_RPC`);
    process.exit(2);
  }
  const confirmations = parseInt(
    arg('confirmations', process.env.INDEXER_CONFIRMATIONS || String(profile.confirmations)), 10);
  const windowSize = parseInt(arg('window', process.env.INDEXER_WINDOW || '400'), 10);
  const rpc = new Rpc(RPC_URL);
  const rpcChainId = parseInt(await rpc.call('eth_chainId', []), 16);
  if (rpcChainId !== chainId)
    throw new Error(`RPC is chain ${rpcChainId}, but chain ${chainId} was selected`);
  const db = openDb(DB_PATH);
  const res = await scanRange({
    rpc, db, from, to, startNumber, note, profile, confirmations, windowSize,
  });
  console.log('SCAN COMPLETE', JSON.stringify(res));
} else if (cmd === 'serve') {
  const port = parseInt(arg('port', '8463'), 10);
  const db = openDb(DB_PATH);
  const meta = readChainMeta(db);
  serve(db, port, meta);
} else if (cmd === 'stats') {
  const db = openDb(DB_PATH);
  console.log(JSON.stringify({ chain: readChainMeta(db), ...computeStats(db) }, null, 2));
} else {
  console.error('commands: scan | serve | stats');
  process.exit(2);
}
