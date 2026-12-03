// Phase 5 M7: reorg handling + crash recovery, proven against real
// local chains (Anvil).
//
//   A. REORG — history A is indexed (2 creates + 1 transfer). The same
//      database is then pointed at a second chain presenting a
//      DIFFERENT history at the same heights (1 different create, no
//      transfer). The next scan must detect the block-hash mismatch,
//      roll back to the common ancestor, and replay: final state must
//      equal a fresh control scan of history B, field for field.
//
//   B. CRASH — a scan over ~20k blocks is SIGKILLed mid-flight (after
//      several windows have committed). Restarting the scan must roll
//      the incomplete range back and rescan cleanly: final state must
//      equal an uninterrupted control scan, with no double-counting.
//
//   node test/reorg-crash.js      (requires foundry's anvil)

import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Rpc } from '../src/rpc.js';
import { openDb } from '../src/db.js';
import { scanRange } from '../src/indexer.js';
import { chainProfile } from '../src/chains.js';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label); }
};
const eq = (a, b, label) => ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const ANVIL = join(process.env.HOME, '.foundry', 'bin', 'anvil');
const MINT = chainProfile(31337).mintAddress;
const dataHex = (s) => '0x' + Buffer.from(s, 'utf8').toString('hex');

async function startAnvil(port) {
  const proc = spawn(ANVIL, ['--port', String(port), '--chain-id', '31337', '--silent'],
    { stdio: 'ignore' });
  const rpc = new Rpc(`http://127.0.0.1:${port}`, { batchSize: 50, concurrency: 2 });
  for (let i = 0; i < 100; i++) {
    try { if (parseInt(await rpc.call('eth_chainId', []), 16) === 31337) return { proc, rpc }; }
    catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`anvil on :${port} never came up`);
}
async function send(rpc, tx) {
  const hash = await rpc.call('eth_sendTransaction', [tx]);
  for (let i = 0; i < 50; i++) {
    const r = await rpc.call('eth_getTransactionReceipt', [hash]);
    if (r) return hash.toLowerCase();
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`no receipt for ${hash}`);
}
const tip = async (rpc) => parseInt(await rpc.call('eth_blockNumber', []), 16);
const stateOf = (db) => db.prepare(
  'SELECT number, id, sha256, creator, initial_owner, owner, transfer_count FROM inscriptions ORDER BY number'
).all();

// ---------------------------------------------------------------- A: reorg
console.log('— reorg: rollback + replay to the presented history —');
{
  const A = await startAnvil(8573);
  const B = await startAnvil(8574);
  try {
    const [a0, a1, a2] = (await A.rpc.call('eth_accounts', [])).map((x) => x.toLowerCase());
    // History A: two creates, then #0 transferred a1 -> a2.
    const aFirst = await send(A.rpc, { from: a1, to: MINT, data: dataHex('data:text/plain,History A piece one') });
    await send(A.rpc, { from: a1, to: MINT, data: dataHex('data:text/plain,History A piece two') });
    await send(A.rpc, { from: a1, to: a2, data: aFirst });
    for (let i = 0; i < 4; i++) await send(A.rpc, { from: a0, to: a0, value: '0x0' });
    const tipA = await tip(A.rpc);

    const dir = mkdtempSync(join(tmpdir(), 'idx-reorg-'));
    const dbA = openDb(join(dir, 'a.db'));
    await scanRange({ rpc: A.rpc, db: dbA, from: 0, to: tipA, startNumber: 0, note: 'history A', log: () => {} });
    const before = stateOf(dbA);
    eq(before.length, 2, 'history A indexed: 2 inscriptions');
    eq(before[0].owner, a2, 'history A: #0 transferred to the second account');

    // History B (same heights, different content): one create, no transfer.
    const [b0, b1] = (await B.rpc.call('eth_accounts', [])).map((x) => x.toLowerCase());
    const bFirst = await send(B.rpc, { from: b1, to: MINT, data: dataHex('data:text/plain,History B only piece') });
    for (let i = 0; i < 6; i++) await send(B.rpc, { from: b0, to: b0, value: '0x0' });
    const tipB = await tip(B.rpc);
    eq(tipB, tipA, 'both histories present the same tip height');

    // Control: fresh scan of B.
    const dbB = openDb(join(dir, 'b.db'));
    await scanRange({ rpc: B.rpc, db: dbB, from: 0, to: tipB, startNumber: 0, note: 'history B control', log: () => {} });

    // Point the history-A database at chain B and scan again.
    await scanRange({ rpc: B.rpc, db: dbA, from: 0, to: tipB, startNumber: 0, note: 'after reorg', log: () => {} });
    const after = stateOf(dbA);
    const control = stateOf(dbB);
    eq(after.length, 1, 'after the reorg the DB holds only history B\'s inscription');
    eq(after[0]?.id, bFirst, 'surviving inscription is history B\'s create');
    ok(!after.some((r) => r.id === aFirst), 'history A\'s inscription is gone (rolled back, not merged)');
    eq(JSON.stringify(after), JSON.stringify(control),
      'post-reorg state equals a fresh scan of history B, field for field');
    eq(dbA.prepare('SELECT COUNT(*) AS n FROM transfers').get().n, 0,
      'history A\'s transfer was rolled back with its blocks');
  } finally { A.proc.kill(); B.proc.kill(); }
}

// ---------------------------------------------------------------- B: crash
console.log('— crash recovery: killed mid-scan, restarted, reconciled —');
{
  const C = await startAnvil(8575);
  try {
    const [c0, c1] = (await C.rpc.call('eth_accounts', [])).map((x) => x.toLowerCase());
    for (let i = 0; i < 20; i++)
      await send(C.rpc, { from: c1, to: MINT, data: dataHex(`data:text/plain,Crash piece ${i}`) });
    await C.rpc.call('anvil_mine', [20000]);
    const tipC = await tip(C.rpc);
    ok(tipC >= 20000, `chain prepared (${tipC} blocks)`);

    const dir = mkdtempSync(join(tmpdir(), 'idx-crash-'));
    // Control: uninterrupted scan.
    const dbCtl = openDb(join(dir, 'control.db'));
    await scanRange({ rpc: C.rpc, db: dbCtl, from: 0, to: tipC, startNumber: 0, windowSize: 100, note: 'control', log: () => {} });
    const control = stateOf(dbCtl);
    eq(control.length, 20, 'control scan indexed all 20 inscriptions');

    // Crashed scan: child process, SIGKILL after several committed windows.
    const crashPath = join(dir, 'crash.db');
    const child = spawn(process.execPath,
      ['test/crash-scan.mjs', `http://127.0.0.1:8575`, crashPath, '0', String(tipC), '0', '100'],
      { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' });
    let reader = null;
    let committedBlocks = 0;
    for (let i = 0; i < 1200; i++) {
      try {
        if (!reader) reader = new DatabaseSync(crashPath, { readOnly: true });
        committedBlocks = reader.prepare(
          'SELECT COALESCE(MAX(blocks),0) AS b FROM ranges').get().b;
      } catch { /* DB file not created yet */ }
      if (committedBlocks >= 300) break;
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    child.kill('SIGKILL');
    await new Promise((r) => child.on('exit', r));
    if (reader) reader.close();
    ok(committedBlocks >= 300, `killed mid-scan with ${committedBlocks} blocks already committed`);
    const probe = openDb(crashPath);
    const incomplete = probe.prepare('SELECT COUNT(*) AS n FROM ranges WHERE complete = 0').get().n;
    eq(incomplete, 1, 'the killed scan left exactly one incomplete range');
    probe.close();

    // Restart the scan against the same DB: recovery + completion.
    const dbCrash = openDb(crashPath);
    await scanRange({ rpc: C.rpc, db: dbCrash, from: 0, to: tipC, startNumber: 0, windowSize: 100, note: 'restarted', log: () => {} });
    const after = stateOf(dbCrash);
    eq(JSON.stringify(after), JSON.stringify(control),
      'recovered state equals the uninterrupted control scan, field for field');
    eq(dbCrash.prepare('SELECT COUNT(*) AS n FROM ranges WHERE complete = 0').get().n, 0,
      'no incomplete ranges remain after recovery');
    eq(dbCrash.prepare('SELECT COUNT(*) AS n FROM inscriptions').get().n, 20,
      'no double-counting: exactly 20 inscriptions after kill + restart');
  } finally { C.proc.kill(); }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
