#!/usr/bin/env node
// RTBNXH ops center — no-execution proof (Phase 5 M2/M12).
//
// The ops center's hard architecture rule: it NEVER executes an
// infrastructure action, of any registry class, including AUTO-SAFE.
// This test statically proves the service has no execution primitive:
// it scans every JavaScript file in the service (server, tools —
// excluding this test itself and .bak backups) for child_process and
// every exec/spawn-family call shape, and fails if any appears.
//
// It also asserts the structural facts the rule depends on:
//   - the server binds 127.0.0.1 only;
//   - the only filesystem writes in server.js target the service's own
//     data directory (incident log, assignment log, report files) —
//     checked by listing every write call site for manual review.
//
// Run: node test/no-exec.test.js   (exit 0 = pass)

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const failures = [];
const notes = [];

function jsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'data' || entry.name === 'node_modules') continue;
      out.push(...jsFiles(p));
    } else if (entry.name.endsWith('.js') && !entry.name.includes('.bak-') && path.resolve(p) !== path.resolve(__filename)) {
      out.push(p);
    }
  }
  return out;
}

// Patterns that would give the process an execution path. Word forms
// like "executed" / "not executed" in prose and strings must NOT trip
// these: each pattern requires a call shape or a module reference.
const FORBIDDEN = [
  { re: /child_process/, why: 'child_process module reference' },
  { re: /\bexecSync\s*\(/, why: 'execSync call' },
  { re: /\bexecFile(?:Sync)?\s*\(/, why: 'execFile call' },
  { re: /\bspawn(?:Sync)?\s*\(/, why: 'spawn call' },
  { re: /\bfork\s*\(/, why: 'fork call' },
  { re: /\.exec\s*\(/, why: 'method .exec( call (child_process / vm style)' },
  { re: /\beval\s*\(/, why: 'eval call' },
  { re: /require\(\s*['"]node:vm['"]\s*\)|require\(\s*['"]vm['"]\s*\)/, why: 'vm module (code execution)' },
  { re: /new\s+Function\s*\(/, why: 'Function constructor (code execution)' },
];

const files = jsFiles(ROOT);
if (!files.length) failures.push('no JavaScript files found to scan — test is misconfigured');

for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  text.split('\n').forEach((line, i) => {
    for (const { re, why } of FORBIDDEN) {
      if (re.test(line)) failures.push(`${rel}:${i + 1} — forbidden ${why}: ${line.trim().slice(0, 120)}`);
    }
  });
}

// Structural assertions on the server itself.
const serverPath = path.join(ROOT, 'server.js');
const server = fs.readFileSync(serverPath, 'utf8');

if (!/server\.listen\(cfg\.port,\s*'127\.0\.0\.1'/.test(server)) {
  failures.push('server.js does not bind 127.0.0.1 explicitly');
}

// Every write call site in server.js, listed for the record. Writes
// must target the data dir (incidents/assignments/reports) only.
const writeSites = [];
server.split('\n').forEach((line, i) => {
  if (/(writeFileSync|appendFileSync|createWriteStream)\s*\(/.test(line)) writeSites.push(`server.js:${i + 1} — ${line.trim().slice(0, 110)}`);
});
notes.push(`filesystem write call sites in server.js (${writeSites.length}):`);
for (const w of writeSites) notes.push(`  ${w}`);
const badWrite = writeSites.filter((w) => !/incidentsFile|assignmentsFile|reports|file/.test(w));
if (badWrite.length) failures.push(`unreviewed write call sites: ${badWrite.join('; ')}`);

// The registry must exist and carry all three classes + NEVER-AUTO set.
try {
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'recovery-actions.json'), 'utf8'));
  const classes = new Set((reg.actions || []).map((a) => a.class));
  for (const c of ['AUTO-SAFE', 'OWNER-GATED', 'NEVER-AUTO']) {
    if (!classes.has(c)) failures.push(`registry is missing class ${c}`);
  }
  const neverAuto = (reg.actions || []).filter((a) => a.class === 'NEVER-AUTO').map((a) => a.id);
  for (const id of ['change-consensus-parameters', 'transfer-rollup-or-contract-ownership', 'mint-or-alter-token-supply', 'change-financial-permissions']) {
    if (!neverAuto.includes(id)) failures.push(`registry NEVER-AUTO set is missing ${id}`);
  }
  notes.push(`registry v${reg.version}: ${reg.actions.length} actions (${[...classes].map((c) => `${c}=${reg.actions.filter((a) => a.class === c).length}`).join(', ')})`);
} catch (e) {
  failures.push(`recovery-actions.json unreadable: ${e.message}`);
}

console.log(`no-exec scan: ${files.length} files (${files.map((f) => path.relative(ROOT, f)).join(', ')})`);
for (const n of notes) console.log(n);
if (failures.length) {
  console.error(`\nFAIL (${failures.length}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\nPASS — no execution primitive exists in the ops center; registry carries all three classes with the full NEVER-AUTO set.');
