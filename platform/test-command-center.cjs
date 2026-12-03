/* RTBNXH Command Center — jsdom verification harness.
   Run: NODE_PATH=~/workspace/noes-tests/node_modules node test-command-center.cjs
   Verifies the WS7 invariants: real-source rendering when sources answer,
   honest unavailable/snapshot states when they don't, a complete
   owner-approval queue, and the no-execution invariant (GET-only fetches,
   no forms, no non-GET methods anywhere in the page). */
'use strict';
const fs = require('fs');
const path = require('path');
let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = require('jsdom')); }
catch (e) { ({ JSDOM, VirtualConsole } = require('/home/hatch/workspace/noes-tests/node_modules/jsdom')); }

const html = fs.readFileSync(path.join(__dirname, 'rtbnxh-command-center.html'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (extra !== undefined ? '  [' + extra + ']' : '')); }
}
function waitFor(fn, timeoutMs) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      let ok = false;
      try { ok = fn(); } catch (e) { /* keep polling */ }
      if (ok) return resolve();
      if (Date.now() - t0 > timeoutMs) return reject(new Error('waitFor timeout'));
      setTimeout(poll, 50);
    })();
  });
}
function makeDom(fetchImpl, calls) {
  const pageErrors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    const msg = String(e && e.message || e);
    if (/not implemented/i.test(msg)) return;
    pageErrors.push(msg);
  });
  vc.on('error', (m) => pageErrors.push(String(m)));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', url: 'http://localhost/platform/rtbnxh-command-center.html', virtualConsole: vc,
    beforeParse(window) {
      window.fetch = (url, opts) => { calls.push({ url: String(url), method: (opts && opts.method) || 'GET' }); return fetchImpl(String(url), opts); };
    }
  });
  return { dom, window: dom.window, document: dom.window.document, pageErrors };
}

(async () => {
  console.log('— static no-execution scan —');
  check('no <form> elements anywhere', !/<form[\s>]/i.test(html));
  check('no form submission calls', !/\.submit\s*\(/.test(html));
  check('no XMLHttpRequest', !/XMLHttpRequest/.test(html));
  check('no sendBeacon', !/sendBeacon/.test(html));
  check('no WebSocket', !/WebSocket/.test(html));
  check('no non-GET method declared anywhere', !/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/i.test(html));
  check('no fetch call passes options with a method', !/fetch\([^)]*\{[^}]*method/.test(html));
  check('no external scripts, styles, or images', !/<script[^>]+src=/i.test(html) && !/<link[\s>]/i.test(html) && !/<img[^>]+src="http/i.test(html));
  check('page declares its read-only nature', html.includes('Read-only.') && html.includes('cannot approve, sign, send, deploy, fund'));

  console.log('— runtime: all live sources failing —');
  const callsA = [];
  const A = makeDom(() => Promise.reject(new Error('connection refused')), callsA);
  await waitFor(() => A.document.querySelector('#opsBody').textContent.includes('unavailable'), 6000);
  const QA = A.window.__CC;
  check('queue renders all 9 owner decisions', A.document.querySelectorAll('#queueList [data-queue]').length === 9,
    'n=' + A.document.querySelectorAll('#queueList [data-queue]').length);
  const required = ['testnet-funding', 'github-app-selection', 'adr-001-ratification', 'founder-allocation', 'market-fee-treasury', 'production-keys'];
  check('queue contains the six required decisions', required.every(id => !!A.document.querySelector('[data-queue="' + id + '"]')),
    required.filter(id => !A.document.querySelector('[data-queue="' + id + '"]')).join(','));
  check('every queue card states what it blocks', Array.from(A.document.querySelectorAll('#queueList [data-queue]')).every(el => /BLOCKS/.test(el.textContent)));
  check('ops panel confesses unavailability with the reason', A.document.querySelector('#opsBody').textContent.includes('Ops center unavailable'));
  check('factory falls back to the labeled snapshot', A.document.querySelector('#factoryBody').textContent.includes('Snapshot — live read unavailable'));
  check('factory snapshot shows the real Pocket Drums record', A.document.querySelector('#factoryBody').textContent.includes('RTBNXH Pocket Drums'));
  check('factory snapshot shows Pocket Drums OWNER_APPROVED', A.document.querySelector('#factoryBody').textContent.includes('OWNER_APPROVED'));
  check('roster renders the embedded snapshot with its generation label',
    A.document.querySelector('#rosterBody').textContent.includes('Snapshot generated') && QA.ROSTER_SNAPSHOT.entries.length >= 15,
    'entries=' + (QA.ROSTER_SNAPSHOT ? QA.ROSTER_SNAPSHOT.entries.length : 'none'));
  check('every fetch the page made was a GET', callsA.length > 0 && callsA.every(c => c.method === 'GET'),
    JSON.stringify(callsA.map(c => c.method)));
  check('zero page script errors (sources failing)', A.pageErrors.length === 0, A.pageErrors.join(' | '));
  A.window.close();

  console.log('— runtime: live fixtures answering —');
  const callsB = [];
  const fixtures = (url) => {
    if (url.includes('/api/status')) return Promise.resolve({ ok: true, json: () => Promise.resolve({
      service: 'rtbnxh-ops-center', chainLabel: 'RTBNXH local simulation', overall: 'WARN', at: '2026-12-01T23:00:00Z',
      chain: { chainId: 31337, head: 900, finalized: 880 }, openIncidents: 1, totalIncidents: 3,
      detectors: [{ id: 'rpc', name: 'RPC health', level: 'OK' }, { id: 'stall', name: 'Block stall', level: 'WARN' }] }) });
    if (url.includes('/api/incidents')) return Promise.resolve({ ok: true, json: () => Promise.resolve([
      { id: 'INC-20261201-0009', detectorId: 'block-stall', level: 'WARN', state: 'acknowledged', openedAt: '2026-12-01T22:43:05Z' } ]) });
    if (url.includes('/api/report')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ markdown: '# RTBNXH — Network Status Report\nFixture report body.' }) });
    if (url.includes('status.json')) return Promise.resolve({ ok: true, json: () => Promise.resolve({
      app: 'Fixture Drums', slug: 'fixture-drums', status: 'READY_FOR_OWNER_APPROVAL', bytes: 1234,
      sha256: 'aa'.repeat(32), history: [{ stage: 'BUILD', ok: true }, { stage: 'TEST', ok: true }] }) });
    if (url.includes('manifest.json')) return Promise.resolve({ ok: true, json: () => Promise.resolve({
      testResults: { passed: 7, total: 7 }, securityResults: { passed: 9, total: 9 } }) });
    return Promise.reject(new Error('unfixtured URL: ' + url));
  };
  const B = makeDom(fixtures, callsB);
  await waitFor(() => B.document.querySelector('#opsBody').textContent.includes('Live read'), 6000);
  check('ops panel renders the live status (head 900, WARN)', B.document.querySelector('#opsBody').textContent.includes('900') && B.document.querySelector('#opsBody').textContent.includes('WARN'));
  check('ops panel renders the open incident from the log', B.document.querySelector('#opsBody').textContent.includes('INC-20261201-0009'));
  check('ops panel renders the report markdown', B.document.querySelector('#opsBody').textContent.includes('Fixture report body.'));
  await waitFor(() => B.document.querySelector('#factoryBody').textContent.includes('Fixture Drums'), 6000);
  check('factory renders the live-read record (not the snapshot)',
    B.document.querySelector('#factoryBody').textContent.includes('Live read from') &&
    !B.document.querySelector('#factoryBody').textContent.includes('Snapshot — live read unavailable'));
  check('factory live record carries the factory test counts', B.document.querySelector('#factoryBody').textContent.includes('7 / 7'));
  check('every fetch the page made was a GET (fixtures)', callsB.length > 0 && callsB.every(c => c.method === 'GET'));
  check('zero page script errors (fixtures)', B.pageErrors.length === 0, B.pageErrors.join(' | '));

  console.log('— runtime: ops center not configured —');
  B.window.__CC.CC_CONFIG.opsCenterBase = '';
  await B.window.__CC.loadOps();
  check('empty opsCenterBase renders the not-configured state', B.document.querySelector('#opsBody').textContent.includes('Not configured'));
  B.window.close();

  console.log('\nRESULT: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR:', e && e.message || e); process.exit(2); });
