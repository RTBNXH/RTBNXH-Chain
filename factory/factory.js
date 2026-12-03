#!/usr/bin/env node
/* RTBNXH Application Factory — pipeline CLI (zero runtime dependencies;
   the TEST stage uses jsdom from the repo's shared harness install).
 *
 * Usage:
 *   NODE_PATH=~/workspace/noes-tests/node_modules node factory.js <concept.json> [--out <dir>]
 *
 * Stages: INTAKE -> SCAFFOLD -> BUILD -> TEST -> SECURITY -> PACKAGE,
 * then the pipeline STOPS at READY_FOR_OWNER_APPROVAL. The factory never
 * inscribes, registers, or publishes anything itself (see README.md).
 *
 * Every stage writes a record into <out>/records/. The content hash rule:
 * sha256 is computed over the assembled file with the {{CONTENT_SHA256}}
 * header token replaced by the literal string UNSIGNED; the token in the
 * shipped file is then replaced by that hash. Verification reverses it.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FACTORY_VERSION = '1.0.0';
const CAP_BYTES = 65536; /* protocol spec: MAX_PAYLOAD_BYTES, decoded payload */
const HASH_TOKEN = '{{CONTENT_SHA256}}';
const HASH_UNSIGNED = 'UNSIGNED';
const TYPES = ['audio', 'game', 'tool', 'media'];
const FACTORY_DIR = __dirname;
const TEMPLATE_PATH = path.join(FACTORY_DIR, 'templates', 'app-shell.html');

function nowIso() { return new Date().toISOString(); }
function sha256Hex(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
}
function fail(stage, msg) { const e = new Error(msg); e.stage = stage; throw e; }

function loadJsdom() {
  try { return require('jsdom'); }
  catch (e) { return require('/home/hatch/workspace/noes-tests/node_modules/jsdom'); }
}

/* ---------------- stage runners ---------------- */

function stageIntake(conceptPath) {
  let raw;
  try { raw = fs.readFileSync(conceptPath, 'utf8'); }
  catch (e) { fail('INTAKE', 'concept spec not readable: ' + e.message); }
  let c;
  try { c = JSON.parse(raw); } catch (e) { fail('INTAKE', 'concept spec is not valid JSON: ' + e.message); }
  const problems = [];
  if (!c.name || typeof c.name !== 'string') problems.push('name (string) is required');
  if (!TYPES.includes(c.type)) problems.push('type must be one of ' + TYPES.join('/'));
  if (!c.description || typeof c.description !== 'string') problems.push('description (string) is required');
  if (!Array.isArray(c.features)) problems.push('features (array) is required');
  if (!/^0x[0-9a-fA-F]{40}$/.test(c.creator || '')) problems.push('creator must be an EVM address (0x + 40 hex)');
  if (c.endpoints !== undefined && !Array.isArray(c.endpoints)) problems.push('endpoints, if present, must be an array of allowed URL prefixes');
  if (problems.length) fail('INTAKE', 'invalid concept spec: ' + problems.join('; '));
  const concept = {
    name: c.name, type: c.type, description: c.description,
    features: c.features, creator: c.creator,
    version: c.version || '1.0.0',
    codeFile: c.codeFile || null, bodyFile: c.bodyFile || null,
    endpoints: c.endpoints || []
  };
  return { concept, record: { stage: 'INTAKE', ok: true, at: nowIso(), concept } };
}

function stageScaffold(concept, conceptDir, outDir) {
  let tpl;
  try { tpl = fs.readFileSync(TEMPLATE_PATH, 'utf8'); }
  catch (e) { fail('SCAFFOLD', 'template missing: ' + e.message); }
  const readPart = (rel, marker) => {
    if (!rel) return '';
    const p = path.resolve(conceptDir, rel);
    try { return fs.readFileSync(p, 'utf8'); }
    catch (e) { fail('SCAFFOLD', 'concept part ' + marker + ' not readable (' + rel + '): ' + e.message); }
  };
  const body = readPart(concept.bodyFile, 'bodyFile');
  const code = concept.codeFile
    ? readPart(concept.codeFile, 'codeFile')
    : "window.__APP_IMPL__ = { name: '" + concept.name.replace(/'/g, '') + "', selftest: function () { return { checks: [{ name: 'shell only (no app code in concept spec)', pass: true, detail: 'scaffold placeholder' }], stubbed: [] }; } };";
  let html = tpl
    .replaceAll('{{NAME}}', concept.name)
    .replaceAll('{{TYPE}}', concept.type)
    .replaceAll('{{VERSION}}', concept.version)
    .replaceAll('{{CREATOR}}', concept.creator)
    .replaceAll('{{DESCRIPTION}}', concept.description);
  html = html.replace('<!--APP_BODY-->', () => body);
  html = html.replace('/*APP_CODE*/', () => code);
  const srcDir = path.join(outDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const file = path.join(srcDir, slugify(concept.name) + '.scaffolded.html');
  fs.writeFileSync(file, html);
  return {
    html, file,
    record: { stage: 'SCAFFOLD', ok: true, at: nowIso(), template: path.relative(FACTORY_DIR, TEMPLATE_PATH), output: file, bytes: Buffer.byteLength(html) }
  };
}

function stageBuild(scaffolded, slug, outDir) {
  const hashInput = scaffolded.replaceAll(HASH_TOKEN, HASH_UNSIGNED);
  const sha = sha256Hex(Buffer.from(hashInput, 'utf8'));
  const finalHtml = scaffolded.replaceAll(HASH_TOKEN, sha);
  const bytes = Buffer.byteLength(finalHtml, 'utf8');
  const buildDir = path.join(outDir, 'build');
  fs.mkdirSync(buildDir, { recursive: true });
  const file = path.join(buildDir, slug + '.html');
  fs.writeFileSync(file, finalHtml);
  const withinCap = bytes <= CAP_BYTES;
  const record = { stage: 'BUILD', ok: withinCap, at: nowIso(), file, sha256: sha, bytes, capBytes: CAP_BYTES, withinCap,
    hashRule: 'sha256 over file bytes with the header content-sha256 token replaced by UNSIGNED' };
  if (!withinCap) fail('BUILD', 'assembled app is ' + bytes + ' bytes, over the ' + CAP_BYTES + '-byte inscription cap; refusing to continue');
  return { html: finalHtml, file, sha256: sha, bytes, record };
}

async function stageTest(build, concept) {
  const { JSDOM, VirtualConsole } = loadJsdom();
  const checks = [];
  const ck = (name, pass, detail) => checks.push({ name, pass: !!pass, detail: String(detail == null ? '' : detail) });

  ck('size within inscription cap', build.bytes <= CAP_BYTES, build.bytes + ' / ' + CAP_BYTES + ' bytes');

  const headerMatch = build.html.match(/<!--([\s\S]*?)-->/);
  const header = headerMatch ? headerMatch[1] : '';
  ck('header comment carries name/version/creator',
    header.includes(concept.name) && header.includes(concept.version) && header.includes(concept.creator),
    'first comment block inspected');
  const rehashed = sha256Hex(Buffer.from(build.html.replaceAll(build.sha256, HASH_UNSIGNED), 'utf8'));
  ck('content hash verifies', rehashed === build.sha256, 'sha256 ' + build.sha256.slice(0, 12) + '…');

  const extUrls = build.html.match(/https?:\/\/[^\s"'<>]+/g) || [];
  ck('no external URLs anywhere in file', extUrls.length === 0, extUrls.length ? extUrls.join(', ') : 'none found');

  const pageErrors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => pageErrors.push(String((e && e.message) || e)));
  vc.on('error', (m) => pageErrors.push(String(m)));
  let dom;
  try {
    dom = new JSDOM(build.html, { runScripts: 'dangerously', url: 'http://localhost/', virtualConsole: vc });
  } catch (e) { fail('TEST', 'jsdom could not parse the app: ' + e.message); }
  const { window } = dom;
  await new Promise((r) => setTimeout(r, 60)); /* let deferred scripts settle */
  ck('parses and loads with zero page script errors', pageErrors.length === 0, pageErrors.join(' | ') || 'clean');
  ck('self-test hook present', typeof window.__APP_SELFTEST__ === 'function', 'window.__APP_SELFTEST__');
  let selftest = null;
  if (typeof window.__APP_SELFTEST__ === 'function') {
    try { selftest = window.__APP_SELFTEST__(); } catch (e) { selftest = { pass: false, checks: [], error: e.message }; }
  }
  ck('app self-test passes', !!(selftest && selftest.pass),
    selftest ? (selftest.checks || []).filter((c) => c.pass).length + '/' + (selftest.checks || []).length + ' inner checks' : 'no result');
  try { window.close(); } catch (e) { /* noop */ }

  const passed = checks.filter((c) => c.pass).length;
  const record = { stage: 'TEST', ok: passed === checks.length, at: nowIso(), checks, passed, total: checks.length,
    selftest: selftest ? { pass: selftest.pass, checks: selftest.checks || [], stubbed: selftest.stubbed || [] } : null };
  if (record.ok !== true) fail('TEST', 'test stage failed: ' + checks.filter((c) => !c.pass).map((c) => c.name).join('; '));
  return { record, selftest };
}

function stageSecurity(build, concept) {
  const s = build.html;
  const checks = [];
  const ck = (name, pass, detail) => checks.push({ name, pass: !!pass, detail: String(detail == null ? '' : detail) });

  ck('no-eval', !/\beval\s*\(/.test(s), 'eval( must not appear');
  ck('no-function-constructor', !/new\s+Function\s*\(/.test(s), 'new Function( must not appear');
  ck('no-external-script-src', !/<script[^>]*\ssrc\s*=/i.test(s), 'all scripts are inline');
  ck('no-external-stylesheet', !/<link\b/i.test(s), 'no <link> tags; all styles are inline');
  ck('no-external-media-src', !/<(img|iframe|audio|video|source|embed|object)\b[^>]*\ssrc\s*=\s*["']https?:/i.test(s), 'no remote media sources');
  ck('no-remote-resource-urls', !/(src|href)\s*=\s*["']https?:\/\//i.test(s), 'no http(s) src/href attributes');

  const netCalls = [];
  for (const pat of [/fetch\s*\(/g, /XMLHttpRequest/g, /WebSocket\s*\(/g, /EventSource\s*\(/g, /sendBeacon\s*\(/g]) {
    const m = s.match(pat); if (m) netCalls.push(pat.source + ' x' + m.length);
  }
  const allowed = concept.endpoints || [];
  ck('no-network-calls-to-unconfigured-endpoints', netCalls.length === 0 || allowed.length > 0,
    netCalls.length ? 'found: ' + netCalls.join(', ') + (allowed.length ? ' (concept declares endpoints; manual review required)' : ' (concept declares no endpoints)') : 'no fetch/XHR/WebSocket/EventSource/sendBeacon usage');

  const storageWrites = s.match(/(localStorage|sessionStorage)\s*\.\s*setItem\s*\([^)]*\)/g) || [];
  const secretWrites = storageWrites.filter((w) => /seed|mnemonic|private|secret|password|api[-_]?key/i.test(w));
  ck('no-secret-storage', secretWrites.length === 0,
    storageWrites.length ? storageWrites.length + ' storage write(s), none matching secret patterns' : 'no localStorage/sessionStorage writes');

  ck('no-dynamic-code-import', !/importScripts\s*\(/.test(s) && !/import\s*\(\s*["']https?:/i.test(s), 'no importScripts / remote dynamic import');

  const passed = checks.filter((c) => c.pass).length;
  const record = { stage: 'SECURITY', ok: passed === checks.length, at: nowIso(), checks, passed, total: checks.length };
  if (!record.ok) fail('SECURITY', 'security stage failed: ' + checks.filter((c) => !c.pass).map((c) => c.name).join('; '));
  return { record };
}

function stagePackage(ctx) {
  const { concept, build, testRecord, securityRecord, outDir, slug } = ctx;
  const relDir = path.join(outDir, 'release');
  fs.mkdirSync(relDir, { recursive: true });
  const appFileName = slug + '.html';
  fs.writeFileSync(path.join(relDir, appFileName), build.html);

  const manifest = {
    name: concept.name, slug, type: concept.type, version: concept.version,
    description: concept.description, features: concept.features, creator: concept.creator,
    file: appFileName, mimeType: 'text/html',
    sha256: build.sha256, bytes: build.bytes, capBytes: CAP_BYTES,
    hashRule: build.record.hashRule,
    builtAt: nowIso(), builtBy: 'RTBNXH Application Factory v' + FACTORY_VERSION,
    testResults: { passed: testRecord.passed, total: testRecord.total, selftestPassed: !!(testRecord.selftest && testRecord.selftest.pass), selftestStubbed: (testRecord.selftest && testRecord.selftest.stubbed) || [] },
    securityResults: { passed: securityRecord.passed, total: securityRecord.total },
    status: 'READY_FOR_OWNER_APPROVAL',
    approvalGate: 'OWNER-APPROVAL-GATED: the factory stops here. It never inscribes, registers, or publishes. Inscription and registration happen only after explicit owner approval, outside this pipeline.'
  };
  fs.writeFileSync(path.join(relDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const registration = {
    appId: 'rtbnxh-app-' + build.sha256.slice(0, 16),
    name: concept.name, type: concept.type, version: concept.version,
    description: concept.description, creator: concept.creator,
    contentSha256: build.sha256, bytes: build.bytes, mimeType: 'text/html',
    compatibility: 'single-file HTML; modern browser with Web Audio (for audio type); no external requests',
    testStatus: 'passed ' + testRecord.passed + '/' + testRecord.total,
    securityStatus: 'passed ' + securityRecord.passed + '/' + securityRecord.total,
    inscriptionId: null, inscriptionTx: null,
    network: 'RTBNXH',
    status: 'awaiting-inscription',
    requiresOwnerApproval: true,
    flow: 'Owner approves -> the app file is inscribed (inscription is the source artifact) -> the inscription ID is recorded here -> this registration payload is submitted to the AppRegistry naming that inscription. This payload alone registers nothing.'
  };
  fs.writeFileSync(path.join(relDir, 'registration.json'), JSON.stringify(registration, null, 2) + '\n');

  return { record: { stage: 'PACKAGE', ok: true, at: nowIso(), releaseDir: relDir, files: [appFileName, 'manifest.json', 'registration.json'] }, manifest, registration };
}

/* ---------------- main ---------------- */

async function main() {
  const args = process.argv.slice(2);
  const conceptArg = args.find((a) => !a.startsWith('--'));
  const outIdx = args.indexOf('--out');
  if (!conceptArg) {
    console.error('usage: node factory.js <concept.json> [--out <dir>]');
    process.exit(2);
  }
  const conceptPath = path.resolve(conceptArg);
  const conceptDir = path.dirname(conceptPath);

  const intake = stageIntake(conceptPath);
  const { concept } = intake;
  const slug = slugify(concept.name);
  const outDir = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.join(FACTORY_DIR, 'builds', slug);
  const recordsDir = path.join(outDir, 'records');
  fs.mkdirSync(recordsDir, { recursive: true });
  fs.copyFileSync(conceptPath, path.join(outDir, 'concept.json'));

  const history = [];
  const writeRecord = (rec) => {
    history.push({ stage: rec.stage, ok: rec.ok, at: rec.at });
    fs.writeFileSync(path.join(recordsDir, rec.stage.toLowerCase() + '.json'), JSON.stringify(rec, null, 2) + '\n');
    fs.writeFileSync(path.join(outDir, 'status.json'), JSON.stringify({ app: concept.name, slug, status: 'IN_PROGRESS', history }, null, 2) + '\n');
  };
  const writeStatus = (status, extra) => {
    fs.writeFileSync(path.join(outDir, 'status.json'), JSON.stringify(Object.assign({ app: concept.name, slug, status, history }, extra || {}), null, 2) + '\n');
  };

  try {
    writeRecord(intake.record);
    console.log('INTAKE    ok — ' + concept.name + ' (' + concept.type + ', v' + concept.version + ')');

    const scaf = stageScaffold(concept, conceptDir, outDir);
    writeRecord(scaf.record);
    console.log('SCAFFOLD  ok — ' + scaf.record.bytes + ' bytes from template');

    const build = stageBuild(scaf.html, slug, outDir);
    writeRecord(build.record);
    console.log('BUILD     ok — ' + build.bytes + ' bytes (cap ' + CAP_BYTES + '), sha256 ' + build.sha256.slice(0, 16) + '…');

    const test = await stageTest(build, concept);
    writeRecord(test.record);
    console.log('TEST      ok — ' + test.record.passed + '/' + test.record.total + ' generic checks, self-test ' + (test.record.selftest.pass ? 'PASS' : 'FAIL'));

    const sec = stageSecurity(build, concept);
    writeRecord(sec.record);
    console.log('SECURITY  ok — ' + sec.record.passed + '/' + sec.record.total + ' checks');

    const pkg = stagePackage({ concept, build, testRecord: test.record, securityRecord: sec.record, outDir, slug });
    writeRecord(pkg.record);
    console.log('PACKAGE   ok — release/ written (app, manifest.json, registration.json)');

    writeStatus('READY_FOR_OWNER_APPROVAL', { sha256: build.sha256, bytes: build.bytes });
    console.log('\nSTATUS: READY_FOR_OWNER_APPROVAL — pipeline stops at the owner approval gate.');
    console.log('Nothing was inscribed, registered, or published.');
  } catch (e) {
    const stage = e.stage || 'UNKNOWN';
    const rec = { stage, ok: false, at: nowIso(), error: e.message };
    try {
      fs.writeFileSync(path.join(recordsDir, stage.toLowerCase() + '.json'), JSON.stringify(rec, null, 2) + '\n');
      history.push({ stage, ok: false, at: rec.at });
      writeStatus('FAILED_AT_' + stage, { error: e.message });
    } catch (_) { /* records dir may not exist if intake itself failed */ }
    console.error(stage + ' FAILED — ' + e.message);
    process.exit(1);
  }
}

main();
