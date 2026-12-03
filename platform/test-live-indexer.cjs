/* Live platform <-> indexer integration proof (audit P0-8).
   Requires the reference indexer serving a populated DB on :8463:
     INDEXER_DB=<verified-4663-db> node ../indexer/src/cli.js serve --port 8463
   Then:
     NODE_PATH=~/workspace/noes-tests/node_modules node test-live-indexer.cjs
   Loads the platform in jsdom with the window's fetch bridged to real
   HTTP, and asserts the gallery renders from LIVE indexer responses
   (not the bundled sample data). */
'use strict';
const fs = require('fs');
const path = require('path');
let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = require('jsdom')); }
catch (e) { ({ JSDOM, VirtualConsole } = require('/home/hatch/workspace/noes-tests/node_modules/jsdom')); }

const html = fs.readFileSync(path.join(__dirname, 'rtbnxh-inscriptions.html'), 'utf8');
const pageErrors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => {
  const msg = String(e && e.message || e);
  if (/not implemented/i.test(msg) && /scrollTo/i.test(msg)) return;
  pageErrors.push(msg);
});
vc.on('error', (m) => pageErrors.push(String(m)));

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  url: 'http://localhost/',
  virtualConsole: vc,
  beforeParse(window) {
    window.fetch = (url, opts) => fetch(url, opts);
    window.AbortController = AbortController;
  },
});
const { window } = dom;
const { document } = window;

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

(async () => {
  await waitFor(() => window.__RTBNXH && window.__RTBNXH.state.live === true, 20000);
  const H = window.__RTBNXH;
  const api = await (await fetch('http://localhost:8463/inscriptions?limit=200')).json();

  check('platform connected live to the indexer (no sample fallback)', H.state.live === true);
  check('demo banner hidden in live mode', !document.querySelector('#demoBanner').classList.contains('show'));
  check('state holds every inscription the API serves',
    H.state.items.length === api.total && api.total > 0,
    `state=${H.state.items.length} api.total=${api.total}`);
  const cards = document.querySelectorAll('#gallery .card');
  check('gallery renders one card per live inscription', cards.length === api.total, 'cards=' + cards.length);

  // Spot check: inscription #13798 (the RTBNXH HTML piece) — platform
  // state must carry the indexer's record field-for-field.
  const rec = api.items.find((r) => r.number === 13798);
  const item = H.state.items.find((x) => x.id === 13798);
  check('spot check: #13798 present in platform state', !!item && !!rec);
  if (item && rec) {
    check('spot check: owner matches the indexer record', item.owner === rec.owner, `${item.owner} vs ${rec.owner}`);
    check('spot check: creator matches the indexer record', item.creator === rec.creator);
    check('spot check: size is the indexer size (calldata bytes), not a data-URI length',
      item.size === rec.size, `${item.size} vs ${rec.size}`);
    check('spot check: tx id matches the indexer record', item.tx === rec.id);
    check('spot check: content bytes were fetched (data URI rebuilt from /content/:n)',
      typeof item.dataUri === 'string' && item.dataUri.startsWith('data:text/html;base64,'),
      (item.dataUri || '').slice(0, 40));
    H.openDetail(13798);
    const detail = document.querySelector('#detailBody').innerHTML;
    check('spot check: detail view renders the live owner',
      detail.includes(rec.owner.slice(0, 6)), detail.slice(0, 200));
  }
  check('zero page script errors in live mode', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\nRESULT: ' + passed + ' passed, ' + failed + ' failed');
  window.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('PROOF ERROR:', e && e.message || e); process.exit(2); });
