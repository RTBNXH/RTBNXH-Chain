// Child-process scan runner for the crash-recovery test: runs one
// scanRange as a standalone process so the parent test can SIGKILL it
// mid-scan and then verify recovery.
//   node test/crash-scan.mjs <rpcUrl> <dbPath> <from> <to> <startNumber> <windowSize>
import { Rpc } from '../src/rpc.js';
import { openDb } from '../src/db.js';
import { scanRange } from '../src/indexer.js';

const [url, dbPath, from, to, startNumber, windowSize] = process.argv.slice(2);
const rpc = new Rpc(url);
const db = openDb(dbPath);
const res = await scanRange({
  rpc, db,
  from: parseInt(from, 10), to: parseInt(to, 10),
  startNumber: parseInt(startNumber, 10),
  windowSize: parseInt(windowSize, 10),
  note: 'crash-test',
  log: () => {},
});
console.log('CHILD SCAN COMPLETE', JSON.stringify(res.counters));
