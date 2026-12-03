// Shared statistics computation (CLI `stats` and HTTP GET /stats).

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[i];
}

export function computeStats(db) {
  const one = (sql) => db.prepare(sql).get();
  const totals = one(`
    SELECT
      (SELECT COALESCE(SUM(blocks),0) FROM ranges) AS blocks_scanned,
      (SELECT COALESCE(SUM(txs),0) FROM ranges) AS txs_seen,
      (SELECT COALESCE(SUM(candidates),0) FROM ranges) AS candidates,
      (SELECT COUNT(*) FROM inscriptions) AS valid,
      (SELECT COUNT(*) FROM duplicates) AS duplicates,
      (SELECT COUNT(*) FROM rejected) AS rejected,
      (SELECT COALESCE(SUM(transfers_applied),0) FROM ranges) AS eoa_transfers,
      (SELECT COALESCE(SUM(event_transfers_applied),0) FROM ranges) AS event_transfers,
      (SELECT COALESCE(SUM(transfers_ignored)+SUM(event_transfers_ignored),0) FROM ranges) AS transfers_ignored,
      (SELECT COUNT(*) FROM observations) AS unknown_id_transfers
  `);
  const byKind = db
    .prepare('SELECT kind, COUNT(*) AS n FROM inscriptions GROUP BY kind ORDER BY n DESC')
    .all();
  const byMime = db
    .prepare('SELECT mime, COUNT(*) AS n FROM inscriptions GROUP BY mime ORDER BY n DESC LIMIT 15')
    .all();
  const sizes = db
    .prepare('SELECT calldata_bytes AS cb, content_bytes AS ctb FROM inscriptions ORDER BY cb')
    .all();
  const cb = sizes.map((r) => r.cb);
  const ctb = sizes.map((r) => r.ctb).sort((a, b) => a - b);
  const sizeStats = (arr) => ({
    min: arr[0] ?? 0,
    p50: pct(arr, 50),
    p90: pct(arr, 90),
    p99: pct(arr, 99),
    max: arr[arr.length - 1] ?? 0,
    mean: arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0,
    over_65kb: arr.filter((x) => x > 65536).length, // spec §3.5 cap: 65,536 bytes
  });
  const ranges = db.prepare('SELECT * FROM ranges ORDER BY from_block').all();
  const holders = one('SELECT COUNT(DISTINCT owner) AS n FROM inscriptions').n;
  return {
    ...totals,
    distinct_owners: holders,
    by_kind: Object.fromEntries(byKind.map((r) => [r.kind, r.n])),
    by_mime: Object.fromEntries(byMime.map((r) => [r.mime, r.n])),
    calldata_size_bytes: sizeStats(cb),
    content_size_bytes: sizeStats(ctb),
    ranges: ranges.map((r) => ({
      from_block: r.from_block, to_block: r.to_block, start_number: r.start_number,
      blocks: r.blocks, valid: r.valid, duplicates: r.duplicates, note: r.note,
    })),
  };
}
