// The scanning engine. Walks blocks in canonical order, applies the
// protocol rules of the chain's rule namespace (see chains.js), and
// maintains ownership state in SQLite. Ranges must be scanned in
// chronological order; each range is seeded with the canonical number
// of its first inscription (0 at the protocol genesis block; for later
// sample windows the seed is resolved by src/anchor.js against
// Ordihood's public API — the API is used ONLY to choose the starting
// counter, never for state).
//
// Hardening (Phase 5 M7):
//   - Every processed block's hash is recorded (blocks table). Before a
//     scan, stored hashes are compared against the chain: on a mismatch
//     the indexer walks down to the common ancestor, rolls back all
//     state derived above it, and replays from there. The same check
//     runs per-block during a scan (parent-hash linkage); a mid-scan
//     reorg aborts the window, rolls back, and retries the range once.
//   - A confirmation buffer (profile.confirmations, default 2 — spec
//     §2 FINALITY_DEPTH) caps scans at tip - confirmations, so numbers
//     are only assigned to blocks that are final under the profile.
//     Historical ranges far below the tip are unaffected.
//   - Crash recovery: a range row is inserted with complete = 0 and
//     flipped to 1 only when the range finishes. A scan that finds an
//     incomplete range first rolls it back to its first block - 1 and
//     rescans cleanly, so a killed scan never double-counts.

import {
  hexToBuffer,
  looksLikeDataUri,
  parseDataUri,
  sha256Hex,
  transferIds,
} from './protocol.js';
import {
  chainProfile,
  normalizeMime,
  rtbnxhCreationViolation,
} from './chains.js';
import {
  incompleteRanges,
  rollbackToHeight,
  stampChainMeta,
  storedBlockHash,
  storedTip,
} from './db.js';

const lc = (s) => (s ? s.toLowerCase() : s);

export class ReorgError extends Error {
  constructor(height) {
    super(`reorg detected at block ${height}: parent hash does not match the recorded chain`);
    this.height = height;
  }
}

const hex = (n) => '0x' + n.toString(16);

// Walk down from the highest recorded height comparing stored block
// hashes against the chain's; return the highest height whose stored
// hash still matches (the common ancestor), or -1 if none does. Stops
// at the first height with no recorded hash (unverifiable history is
// kept; everything recorded above a mismatch is rolled back by the
// caller).
export async function findCommonAncestor(rpc, db, rpcTip) {
  const tip = storedTip(db);
  if (tip === null) return null;
  let h = Math.min(tip, rpcTip);
  while (h >= 0) {
    const stored = storedBlockHash(db, h);
    if (stored === null) return h;
    const blk = await rpc.call('eth_getBlockByNumber', [hex(h), false]);
    if (!blk) return h - 1;
    if (lc(blk.hash) === stored) return h;
    h--;
  }
  return -1;
}

// Compare recorded history against the chain and roll back on a reorg.
// Returns the ancestor height when a rollback happened, else null.
export async function reorgCheck(rpc, db) {
  if (storedTip(db) === null) return null;
  const rpcTip = parseInt(await rpc.call('eth_blockNumber', []), 16);
  const anc = await findCommonAncestor(rpc, db, rpcTip);
  if (anc !== null && anc < storedTip(db)) {
    rollbackToHeight(db, anc);
    return anc;
  }
  return null;
}

export async function scanRange(opts) {
  const { rpc, db } = opts;
  let profile = opts.profile || null;
  if (!profile) {
    const cid = parseInt(await rpc.call('eth_chainId', []), 16);
    profile = chainProfile(cid, opts.rules ?? null);
  }
  // Refuse to mix chains/namespaces in one database.
  stampChainMeta(db, profile.chainId, profile.namespace);
  // Crash recovery: roll back any range a previous scan left unfinished.
  for (const r of incompleteRanges(db)) rollbackToHeight(db, r.from_block - 1);
  // Reorg check against recorded history.
  await reorgCheck(rpc, db);
  try {
    return await scanRangeCore({ ...opts, profile });
  } catch (e) {
    if (e instanceof ReorgError) {
      const rpcTip = parseInt(await rpc.call('eth_blockNumber', []), 16);
      const anc = await findCommonAncestor(rpc, db, rpcTip);
      if (anc !== null) rollbackToHeight(db, anc);
      return await scanRangeCore({ ...opts, profile }); // one retry
    }
    throw e;
  }
}

async function scanRangeCore({
  rpc,
  db,
  from,
  to,
  startNumber,
  note = '',
  profile,
  confirmations = profile.confirmations ?? 0,
  windowSize = 400,
  log = (...a) => console.log(...a),
}) {
  // Confirmation buffer: never scan into blocks that are not yet final.
  let effectiveTo = to;
  if (confirmations > 0) {
    const rpcTip = parseInt(await rpc.call('eth_blockNumber', []), 16);
    effectiveTo = Math.min(to, rpcTip - confirmations);
  }
  const c = {
    blocks: 0, txs: 0, candidates: 0, valid: 0, duplicates: 0, malformed: 0,
    oversize: 0, disallowed: 0,
    failedCandidates: 0, transferTxs: 0, transfersApplied: 0, transfersIgnored: 0,
    eventTransfersApplied: 0, eventTransfersIgnored: 0, observations: 0,
  };
  if (effectiveTo < from) {
    log(`nothing to scan: range ${from}..${to} is inside the ${confirmations}-block confirmation buffer`);
    return { rangeId: null, counters: c, nextNumber: startNumber, effectiveTo };
  }

  const insRange = db.prepare(
    `INSERT INTO ranges (from_block, to_block, start_number, note, scanned_at, complete)
     VALUES (?, ?, ?, ?, ?, 0) RETURNING id`
  );
  const rangeId = insRange.get(from, effectiveTo, startNumber, note, new Date().toISOString()).id;

  // Load existing state (supports multiple chronological ranges in one DB).
  const bySha = new Map();
  const byId = new Map();
  for (const row of db.prepare('SELECT number, id, sha256, owner FROM inscriptions').all()) {
    bySha.set(row.sha256, row.number);
    byId.set(row.id, { number: row.number, owner: row.owner });
  }
  let nextNumber = startNumber;

  // Contract transfer events for the whole range, grouped by block:txIndex.
  log(`fetching protocol transfer events for ${from}..${effectiveTo} ...`);
  const logs = await rpc.logs(from, effectiveTo, profile.transferTopic);
  const logsByTx = new Map();
  for (const l of logs) {
    const key = `${parseInt(l.blockNumber, 16)}:${parseInt(l.transactionIndex, 16)}`;
    if (!logsByTx.has(key)) logsByTx.set(key, []);
    logsByTx.get(key).push(l);
  }
  for (const arr of logsByTx.values())
    arr.sort((a, b) => parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));
  log(`  ${logs.length} protocol transfer events in range`);

  const stIns = db.prepare(
    `INSERT INTO inscriptions (number, id, sha256, block, tx_index, range_id, creator,
       initial_owner, owner, mime, kind, base64, calldata_bytes, content_bytes,
       name, parent, traits, params_raw, json_op)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stContent = db.prepare('INSERT INTO content (number, data) VALUES (?, ?)');
  const stDup = db.prepare(
    `INSERT INTO duplicates (tx_hash, block, tx_index, range_id, sha256, dup_of_number, creator, recipient, calldata_bytes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stRej = db.prepare(
    'INSERT INTO rejected (tx_hash, block, tx_index, range_id, reason) VALUES (?, ?, ?, ?, ?)'
  );
  const stTr = db.prepare(
    `INSERT INTO transfers (number, inscription_id, from_addr, to_addr, block, tx_index, log_index, tx_hash, via)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stObs = db.prepare(
    `INSERT INTO observations (tx_hash, block, tx_index, inscription_id, from_addr, to_addr, via, range_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stOwner = db.prepare(
    'UPDATE inscriptions SET owner = ?, transfer_count = transfer_count + 1 WHERE number = ?'
  );
  const stBlock = db.prepare(
    'INSERT OR REPLACE INTO blocks (height, hash, parent_hash) VALUES (?, ?, ?)'
  );
  const stRange = db.prepare(
    `UPDATE ranges SET blocks=?, txs=?, candidates=?, valid=?, duplicates=?, malformed=?,
       oversize=?, disallowed=?,
       transfer_txs=?, transfers_applied=?, transfers_ignored=?,
       event_transfers_applied=?, event_transfers_ignored=?, observations=? WHERE id=?`
  );
  const saveCounters = () =>
    stRange.run(c.blocks, c.txs, c.candidates, c.valid, c.duplicates, c.malformed,
      c.oversize, c.disallowed,
      c.transferTxs, c.transfersApplied, c.transfersIgnored,
      c.eventTransfersApplied, c.eventTransfersIgnored, c.observations, rangeId);

  const applyTransfer = (id, fromAddr, toAddr, blockNum, txIndex, logIndex, txHash, via) => {
    const rec = byId.get(id);
    if (!rec) {
      stObs.run(txHash, blockNum, txIndex, id, fromAddr, toAddr, via, rangeId);
      c.observations++;
      return;
    }
    if (rec.owner !== fromAddr) {
      if (via === 'event') c.eventTransfersIgnored++; else c.transfersIgnored++;
      return;
    }
    stTr.run(rec.number, id, fromAddr, toAddr, blockNum, txIndex, logIndex, txHash, via);
    stOwner.run(toAddr, rec.number);
    rec.owner = toAddr;
    if (via === 'event') c.eventTransfersApplied++; else c.transfersApplied++;
  };

  let windowBlocks = [];
  const t0 = Date.now();
  // Parent-hash linkage across the scan: seeded from the recorded hash
  // of the block just before the range (when one exists).
  let lastHash = storedBlockHash(db, from - 1);

  const processWindow = async () => {
    if (!windowBlocks.length) return;
    // Pass 1: collect candidate tx hashes, fetch receipts in bulk.
    const candHashes = [];
    for (const blk of windowBlocks)
      for (const tx of blk.transactions) {
        const input = hexToBuffer(tx.input || '0x');
        if (looksLikeDataUri(input) || transferIds(input)) candHashes.push(tx.hash);
      }
    const receipts = candHashes.length ? await rpc.receipts(candHashes) : new Map();
    const ok = (h) => {
      const r = receipts.get(h);
      return r && (r.status === '0x1' || r.status === undefined);
    };
    // Pass 2: apply rules in canonical order.
    db.exec('BEGIN');
    try {
      for (const blk of windowBlocks) {
        const blockNum = parseInt(blk.number, 16);
        const blockHash = lc(blk.hash);
        if (lastHash !== null && lc(blk.parentHash) !== lastHash)
          throw new ReorgError(blockNum);
        lastHash = blockHash;
        stBlock.run(blockNum, blockHash, lc(blk.parentHash));
        c.blocks++;
        const txs = [...blk.transactions].sort(
          (a, b) => parseInt(a.transactionIndex, 16) - parseInt(b.transactionIndex, 16)
        );
        for (const tx of txs) {
          c.txs++;
          const txIndex = parseInt(tx.transactionIndex, 16);
          const input = hexToBuffer(tx.input || '0x');
          const fromAddr = lc(tx.from);
          const toAddr = lc(tx.to);
          if (looksLikeDataUri(input)) {
            c.candidates++;
            if (!ok(tx.hash)) {
              c.failedCandidates++;
              stRej.run(tx.hash, blockNum, txIndex, rangeId, 'tx failed or no receipt');
            } else if (!toAddr) {
              c.failedCandidates++;
              stRej.run(tx.hash, blockNum, txIndex, rangeId, 'contract creation (to = null)');
            } else {
              const parsed = parseDataUri(input);
              if (!parsed || parsed.malformed) {
                c.malformed++;
                stRej.run(tx.hash, blockNum, txIndex, rangeId,
                  'malformed: ' + (parsed?.malformed ?? 'unparseable'));
              } else if (profile.enforceSpecValidity && rtbnxhCreationViolation(parsed)) {
                const reason = rtbnxhCreationViolation(parsed);
                if (reason.startsWith('oversize:')) c.oversize++; else c.disallowed++;
                stRej.run(tx.hash, blockNum, txIndex, rangeId, reason);
              } else {
                const sha = sha256Hex(input);
                if (bySha.has(sha)) {
                  c.duplicates++;
                  stDup.run(tx.hash, blockNum, txIndex, rangeId, sha, bySha.get(sha),
                    fromAddr, toAddr, input.length);
                } else {
                  const number = nextNumber++;
                  const firstOwner = toAddr === profile.mintAddress ? fromAddr : toAddr;
                  const mime = profile.enforceSpecValidity ? normalizeMime(parsed.mime) : parsed.mime;
                  stIns.run(number, lc(tx.hash), sha, blockNum, txIndex, rangeId,
                    fromAddr, firstOwner, firstOwner, mime, parsed.kind,
                    parsed.base64 ? 1 : 0, input.length, parsed.content.length,
                    parsed.params.name ?? null, parsed.params.parent ?? null,
                    parsed.params.traits ?? null, parsed.paramsRaw || null,
                    parsed.jsonOp ? JSON.stringify(parsed.jsonOp) : null);
                  stContent.run(number, parsed.content);
                  bySha.set(sha, number);
                  byId.set(lc(tx.hash), { number, owner: firstOwner });
                  c.valid++;
                }
              }
            }
          } else {
            const ids = transferIds(input);
            if (ids) {
              c.transferTxs++;
              if (ok(tx.hash)) {
                // Spec §4.1: a transfer addressed to the mint address
                // delivers to the sender (RTBNXH namespace only; the
                // shipped 4663 behavior is preserved unchanged).
                const effTo =
                  profile.transferMintException && toAddr === profile.mintAddress
                    ? fromAddr
                    : toAddr;
                for (const id of ids)
                  applyTransfer(id, fromAddr, effTo, blockNum, txIndex, null, tx.hash, 'eoa');
              } else {
                c.transfersIgnored += ids.length;
              }
            }
          }
          // Contract transfer events emitted by this tx, in log order.
          const evs = logsByTx.get(`${blockNum}:${txIndex}`) || [];
          for (const l of evs) {
            const emitter = lc(l.address);
            const recipient = '0x' + l.topics[1].slice(26).toLowerCase();
            const id = l.topics[2].toLowerCase();
            applyTransfer(id, emitter, recipient, blockNum, txIndex,
              parseInt(l.logIndex, 16), l.transactionHash, 'event');
          }
        }
      }
      saveCounters();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    const lastBlock = parseInt(windowBlocks[windowBlocks.length - 1].number, 16);
    const rate = ((c.blocks / ((Date.now() - t0) / 1000)) || 0).toFixed(0);
    log(`  block ${lastBlock} | scanned ${c.blocks} blocks, ${c.txs} txs | inscriptions +${c.valid} (next #${nextNumber}) | ${rate} blk/s`);
    windowBlocks = [];
  };

  for await (const blk of rpc.blocks(from, effectiveTo)) {
    if (!blk) throw new Error('RPC returned a null block in range');
    windowBlocks.push(blk);
    if (windowBlocks.length >= windowSize) await processWindow();
  }
  await processWindow();

  db.prepare('UPDATE ranges SET complete = 1 WHERE id = ?').run(rangeId);
  log(`range done: ${JSON.stringify(c)}`);
  return { rangeId, counters: c, nextNumber, effectiveTo };
}
