// Storage: SQLite via Node 24's built-in node:sqlite (zero native builds,
// zero npm dependencies — chosen deliberately after verifying it works in
// this VM; the sqlite3 CLI is also present as a fallback for inspection).

import { DatabaseSync } from 'node:sqlite';

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS ranges (
      id INTEGER PRIMARY KEY,
      from_block INTEGER NOT NULL,
      to_block INTEGER NOT NULL,
      start_number INTEGER NOT NULL,
      note TEXT,
      scanned_at TEXT,
      blocks INTEGER DEFAULT 0,
      txs INTEGER DEFAULT 0,
      candidates INTEGER DEFAULT 0,
      valid INTEGER DEFAULT 0,
      duplicates INTEGER DEFAULT 0,
      malformed INTEGER DEFAULT 0,
      transfer_txs INTEGER DEFAULT 0,
      transfers_applied INTEGER DEFAULT 0,
      transfers_ignored INTEGER DEFAULT 0,
      event_transfers_applied INTEGER DEFAULT 0,
      event_transfers_ignored INTEGER DEFAULT 0,
      observations INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS inscriptions (
      number INTEGER PRIMARY KEY,
      id TEXT UNIQUE NOT NULL,
      sha256 TEXT UNIQUE NOT NULL,
      block INTEGER NOT NULL,
      tx_index INTEGER NOT NULL,
      range_id INTEGER,
      creator TEXT NOT NULL,
      initial_owner TEXT NOT NULL,
      owner TEXT NOT NULL,
      mime TEXT,
      kind TEXT,
      base64 INTEGER,
      calldata_bytes INTEGER,
      content_bytes INTEGER,
      name TEXT,
      parent TEXT,
      traits TEXT,
      params_raw TEXT,
      json_op TEXT,
      transfer_count INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS content (
      number INTEGER PRIMARY KEY,
      data BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS duplicates (
      id INTEGER PRIMARY KEY,
      tx_hash TEXT,
      block INTEGER,
      tx_index INTEGER,
      range_id INTEGER,
      sha256 TEXT,
      dup_of_number INTEGER,
      creator TEXT,
      recipient TEXT,
      calldata_bytes INTEGER
    );
    CREATE TABLE IF NOT EXISTS rejected (
      id INTEGER PRIMARY KEY,
      tx_hash TEXT,
      block INTEGER,
      tx_index INTEGER,
      range_id INTEGER,
      reason TEXT
    );
    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY,
      number INTEGER,
      inscription_id TEXT,
      from_addr TEXT,
      to_addr TEXT,
      block INTEGER,
      tx_index INTEGER,
      log_index INTEGER,
      tx_hash TEXT,
      via TEXT
    );
    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY,
      tx_hash TEXT,
      block INTEGER,
      tx_index INTEGER,
      inscription_id TEXT,
      from_addr TEXT,
      to_addr TEXT,
      via TEXT,
      range_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_ins_owner ON inscriptions(owner);
    CREATE INDEX IF NOT EXISTS idx_ins_creator ON inscriptions(creator);
    CREATE INDEX IF NOT EXISTS idx_tr_number ON transfers(number);
  `);
  migrate(db);
  return db;
}

// Additive migrations for databases created by earlier builds (including
// the verified 4663 dataset). Existing rows are never rewritten:
//   - ranges.complete defaults to 1 (ranges written by earlier builds
//     were finished scans; new code inserts 0 and flips to 1 at the end).
//   - ranges.oversize / ranges.disallowed default to 0.
//   - blocks: per-height block hashes for reorg detection (M7). Empty
//     for ranges scanned before this existed — absence means "cannot
//     verify", never "mismatch".
//   - meta: which chain + rule namespace a database belongs to, so a
//     4663 dataset can never be silently extended with another chain.
function migrate(db) {
  const cols = db.prepare('PRAGMA table_info(ranges)').all().map((r) => r.name);
  if (!cols.includes('complete'))
    db.exec('ALTER TABLE ranges ADD COLUMN complete INTEGER DEFAULT 1');
  if (!cols.includes('oversize'))
    db.exec('ALTER TABLE ranges ADD COLUMN oversize INTEGER DEFAULT 0');
  if (!cols.includes('disallowed'))
    db.exec('ALTER TABLE ranges ADD COLUMN disallowed INTEGER DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS blocks (
      height INTEGER PRIMARY KEY,
      hash TEXT NOT NULL,
      parent_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
}

export function readChainMeta(db) {
  const get = (k) => db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null;
  const chainId = get('chain_id');
  return {
    chainId: chainId === null ? null : parseInt(chainId, 10),
    namespace: get('namespace'),
  };
}

export function stampChainMeta(db, chainId, namespace) {
  const cur = readChainMeta(db);
  if (cur.chainId !== null && (cur.chainId !== chainId || cur.namespace !== namespace))
    throw new Error(
      `database belongs to chain ${cur.chainId} (${cur.namespace}); refusing to use it for chain ${chainId} (${namespace})`
    );
  const st = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  st.run('chain_id', String(chainId));
  st.run('namespace', namespace);
}

// Highest block height with a recorded hash, or null when none.
export function storedTip(db) {
  return db.prepare('SELECT MAX(height) AS h FROM blocks').get().h ?? null;
}

export function storedBlockHash(db, height) {
  return db.prepare('SELECT hash FROM blocks WHERE height = ?').get(height)?.hash ?? null;
}

export function incompleteRanges(db) {
  return db.prepare('SELECT * FROM ranges WHERE complete = 0 ORDER BY from_block').all();
}

// Roll back ALL derived state produced by blocks above `height`:
// inscriptions (and their content), transfers, duplicates, rejected
// candidates, observations, recorded block hashes, and scan-range rows
// that reach above the height. Owners/transfer counts of surviving
// inscriptions touched by removed transfers are recomputed by replaying
// their remaining transfers from the initial owner. Rows belonging to a
// deleted range but sitting at or below the height keep their data with
// range_id set to NULL (their range bookkeeping is gone; the rescan
// writes a fresh range row).
export function rollbackToHeight(db, height) {
  db.exec('BEGIN');
  try {
    const affected = db
      .prepare('SELECT DISTINCT number FROM transfers WHERE block > ?')
      .all(height)
      .map((r) => r.number);
    db.prepare('DELETE FROM content WHERE number IN (SELECT number FROM inscriptions WHERE block > ?)').run(height);
    db.prepare('DELETE FROM inscriptions WHERE block > ?').run(height);
    db.prepare('DELETE FROM transfers WHERE block > ?').run(height);
    db.prepare('DELETE FROM duplicates WHERE block > ?').run(height);
    db.prepare('DELETE FROM rejected WHERE block > ?').run(height);
    db.prepare('DELETE FROM observations WHERE block > ?').run(height);
    db.prepare('DELETE FROM blocks WHERE height > ?').run(height);
    const deadRanges = db
      .prepare('SELECT id FROM ranges WHERE to_block > ?')
      .all(height)
      .map((r) => r.id);
    for (const rid of deadRanges) {
      for (const t of ['inscriptions', 'duplicates', 'rejected', 'observations'])
        db.prepare(`UPDATE ${t} SET range_id = NULL WHERE range_id = ?`).run(rid);
      db.prepare('DELETE FROM ranges WHERE id = ?').run(rid);
    }
    const stOwner = db.prepare('UPDATE inscriptions SET owner = ?, transfer_count = ? WHERE number = ?');
    for (const num of affected) {
      const ins = db.prepare('SELECT initial_owner FROM inscriptions WHERE number = ?').get(num);
      if (!ins) continue; // the inscription itself was rolled back
      const trs = db
        .prepare('SELECT to_addr FROM transfers WHERE number = ? ORDER BY block, tx_index, COALESCE(log_index, -1), id')
        .all(num);
      stOwner.run(trs.length ? trs[trs.length - 1].to_addr : ins.initial_owner, trs.length, num);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
