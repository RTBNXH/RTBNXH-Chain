// F-03: /content/:n must serve inscribed bytes under their inscribed
// MIME type WITH containment headers (CSP sandbox, nosniff,
// referrer-policy), so inscription content cannot act as a document on
// the API's own origin.
//   node test/server-headers.js

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { serve, CONTENT_SECURITY_HEADERS } from '../src/server.js';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label); }
};
const eq = (a, b, label) => ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const dir = mkdtempSync(join(tmpdir(), 'idx-headers-'));
const db = openDb(join(dir, 'test.db'));
const html = '<script>alert("inscribed")</script>';
db.prepare(
  `INSERT INTO inscriptions (number, id, sha256, block, tx_index, creator, initial_owner, owner,
     mime, kind, base64, calldata_bytes, content_bytes)
   VALUES (0, ?, ?, 1, 0, ?, ?, ?, 'text/html', 'html', 0, ?, ?)`
).run('0x' + 'ab'.repeat(32), '0x' + 'cd'.repeat(32),
  '0x' + '11'.repeat(20), '0x' + '11'.repeat(20), '0x' + '11'.repeat(20),
  html.length, html.length);
db.prepare('INSERT INTO content (number, data) VALUES (0, ?)').run(Buffer.from(html, 'utf8'));

const server = serve(db, 0);
await new Promise((r) => server.on('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const res = await fetch(base + '/content/0');
eq(res.status, 200, 'content route answers 200');
eq(res.headers.get('content-type'), 'text/html', 'inscribed MIME type is preserved');
eq(res.headers.get('content-security-policy'), CONTENT_SECURITY_HEADERS['content-security-policy'],
  'CSP header present');
ok((res.headers.get('content-security-policy') || '').includes('sandbox'), 'CSP carries the sandbox directive');
eq(res.headers.get('x-content-type-options'), 'nosniff', 'nosniff header present');
eq(res.headers.get('referrer-policy'), 'no-referrer', 'referrer-policy present');
eq(await res.text(), html, 'body is the exact inscribed bytes');

const missing = await fetch(base + '/content/99');
eq(missing.status, 404, 'unknown inscription still 404s');

const list = await fetch(base + '/inscriptions');
eq(list.status, 200, 'JSON routes still work');
eq(list.headers.get('x-content-type-options'), 'nosniff', 'JSON responses carry nosniff too');
const j = await list.json();
eq(j.total, 1, 'listing returns the seeded inscription');

server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
