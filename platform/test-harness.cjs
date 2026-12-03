/* RTBNXH Inscriptions — jsdom verification harness.
   Run: NODE_PATH=~/workspace/noes-tests/node_modules node test-harness.cjs
   Covers the original v1 suite plus the 2026-12-01 spec-alignment checks:
   rtbnxh-20 namespace, lowercase tick rule (spec §9.1), ;edition=x/N stamp
   (spec §7.1), and spec-conformant deploy payloads (spec §9.2). */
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
  if (/not implemented/i.test(msg) && /scrollTo/i.test(msg)) return; // jsdom no-op, not a page error
  pageErrors.push(msg);
});
vc.on('error', (m) => pageErrors.push(String(m)));

const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/', virtualConsole: vc });
const { window } = dom;
const { document } = window;

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (extra !== undefined ? '  [' + extra + ']' : '')); }
}
function hexToStr(hex) { return Buffer.from(hex.replace(/^0x/, ''), 'hex').toString('utf8'); }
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
  await waitFor(() => window.__RTBNXH && window.__RTBNXH.state.items.length === 8, 6000);
  const H = window.__RTBNXH;
  const $ = (s) => document.querySelector(s);

  console.log('— load & gallery —');
  check('zero page script errors on load', pageErrors.length === 0, pageErrors.join(' | '));
  check('gallery renders all 8 sample inscriptions', document.querySelectorAll('#gallery .card').length === 8,
    'cards=' + document.querySelectorAll('#gallery .card').length);
  check('sample-data banner visible (indexer fallback)', $('#demoBanner').classList.contains('show'));
  check('CHAIN_CONFIG chainId 4663 / hex 0x1237', H.CHAIN_CONFIG.chainId === 4663 && H.CHAIN_CONFIG.chainIdHex === '0x1237');
  check('indexer default base is the indexer origin (bare routes, no /api prefix)',
    H.CHAIN_CONFIG.indexerApiUrl === 'http://localhost:8463', H.CHAIN_CONFIG.indexerApiUrl);

  console.log('— search & detail rendering —');
  const search = $('#search');
  search.value = 'neon';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  const narrowed = document.querySelectorAll('#gallery .card');
  check('search "neon" narrows to exactly the Neon Skyline cover', narrowed.length === 1 && narrowed[0].dataset.id === '1024',
    'cards=' + narrowed.length);
  search.value = '';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  check('clearing search restores 8 cards', document.querySelectorAll('#gallery .card').length === 8);

  H.openDetail(1024);
  const detail1024 = $('#detailBody').innerHTML;
  check('sample edition renders as badge "Edition 3 / 100"', detail1024.includes('Edition 3 / 100'));
  check('sample edition renders as stat "3 of 100"', detail1024.includes('3 of 100'));
  H.openDetail(1042);
  const frame = document.querySelector('#detailBody iframe');
  check('HTML app iframe sandbox is exactly "allow-scripts"', !!frame && frame.getAttribute('sandbox') === 'allow-scripts',
    frame ? frame.getAttribute('sandbox') : 'no iframe');

  console.log('— 65 KB cap —');
  check('checkSize(65536) ok', H.checkSize(65536).ok === true);
  check('checkSize(65537) not ok', H.checkSize(65537).ok === false);

  console.log('— edition stamp (spec §7.1: ;edition=x/N) —');
  check('addEditionParams plain', H.addEditionParams('data:text/plain,Hello', 3, 100) === 'data:text/plain;edition=3/100,Hello',
    H.addEditionParams('data:text/plain,Hello', 3, 100));
  check('addEditionParams keeps ;base64 after the stamp',
    H.addEditionParams('data:image/png;base64,AAAA', 2, 10) === 'data:image/png;edition=2/10;base64,AAAA',
    H.addEditionParams('data:image/png;base64,AAAA', 2, 10));

  const paste = $('#pasteInput');
  paste.value = '<!doctype html><title>Tiny App</title><p>hi</p>';
  paste.dispatchEvent(new window.Event('input', { bubbles: true }));
  $('#wEditions').value = '5';
  $('#prepareBtn').click();
  const wizUri = H.state.wiz.payload ? hexToStr(H.state.wiz.payload.data) : '';
  check('wizard payload carries ;edition=1/5', wizUri.includes(';edition=1/5'), wizUri.slice(0, 90));
  check('wizard payload has no legacy ;editions= stamp', !wizUri.includes(';editions='));

  paste.value = 'x'.repeat(70000);
  paste.dispatchEvent(new window.Event('input', { bubbles: true }));
  check('oversize paste keeps Prepare disabled', $('#prepareBtn').disabled === true);
  check('oversize paste shows the cap message', $('#sizeMsg').textContent.includes('OVER the 65 KB hard cap'),
    $('#sizeMsg').textContent.slice(0, 60));

  console.log('— tick validation (spec §9.1: ^[a-z0-9_]{1,32}$, lowercase) —');
  const base = { max: '21000000', lim: '1000', appId: '1042' };
  let v = H.validateTokenDeploy({ ...base, tick: 'DRUMPAD' });
  check('uppercase input normalizes to lowercase and validates', v.ok && v.tick === 'drumpad', JSON.stringify(v.errors));
  v = H.validateTokenDeploy({ ...base, tick: 'kat_token' });
  check('underscore tick validates', v.ok && v.tick === 'kat_token', JSON.stringify(v.errors));
  v = H.validateTokenDeploy({ ...base, tick: 'a'.repeat(32) });
  check('32-char tick validates', v.ok, JSON.stringify(v.errors));
  v = H.validateTokenDeploy({ ...base, tick: 'a'.repeat(33) });
  check('33-char tick rejected', !v.ok);
  v = H.validateTokenDeploy({ ...base, tick: 'bad tick!' });
  check('spaces/punctuation rejected', !v.ok);
  v = H.validateTokenDeploy({ ...base, tick: 'A' });
  check('single-char tick validates (spec min is 1)', v.ok && v.tick === 'a', JSON.stringify(v.errors));
  v = H.validateTokenDeploy({ ...base, tick: '' });
  check('empty tick rejected', !v.ok);

  console.log('— app binding (DeWayn\'s rule) —');
  v = H.validateTokenDeploy({ ...base, tick: 'drumpad', appId: '' });
  check('unbound deploy blocked with "No app, no token"', !v.ok && v.errors.join(' ').includes('No app, no token'));
  v = H.validateTokenDeploy({ ...base, tick: 'drumpad', appId: '999999' });
  check('nonexistent app blocked', !v.ok);
  v = H.validateTokenDeploy({ ...base, tick: 'drumpad', appId: '1024' });
  check('non-app (image) binding blocked', !v.ok);

  console.log('— deploy payload conforms to spec §9.2 —');
  $('#tTick').value = 'DRUMPAD';
  $('#tMax').value = '21000000';
  $('#tLim').value = '1000';
  $('#tApp').value = '1042';
  $('#tokenPrepareBtn').click();
  check('token payload prepared', !!(H.state.tok && H.state.tok.payload));
  const depUri = H.state.tok.payload ? hexToStr(H.state.tok.payload.data) : '';
  const comma = depUri.indexOf(',');
  const depHead = comma >= 0 ? depUri.slice(0, comma) : '';
  const depJson = comma >= 0 ? JSON.parse(decodeURIComponent(depUri.slice(comma + 1))) : {};
  const appTx = H.SAMPLE_INSCRIPTIONS.find((x) => x.id === 1042).tx;
  check('deploy data URI head carries ;parent=<app inscription ID>', depHead.includes(';parent=' + appTx), depHead);
  check('deploy p is rtbnxh-20 (not rhc-20)', depJson.p === 'rtbnxh-20' && !depUri.includes('rhc-20'), depJson.p);
  check('deploy op is deploy', depJson.op === 'deploy');
  check('deploy tick is lowercase and matches the spec regex',
    depJson.tick === 'drumpad' && /^[a-z0-9_]{1,32}$/.test(depJson.tick), depJson.tick);
  check('deploy app field carries the bound app\'s inscription ID (its tx hash)',
    depJson.app === appTx && /^0x[0-9a-f]+$/.test(depJson.app), depJson.app);
  check('deploy max/lim are decimal strings', depJson.max === '21000000' && depJson.lim === '1000');
  const previewJson = JSON.parse($('#tokenPreview').textContent);
  check('on-screen deploy preview matches the payload', previewJson.p === 'rtbnxh-20' && previewJson.app === appTx);
  check('deploy send stays disabled without a wallet', $('#tokenSendBtn').disabled === true);
  check('token panel label names rtbnxh-20, not rhc-20',
    $('#view-token .kicker').textContent.includes('rtbnxh-20') && !$('#view-token .kicker').textContent.includes('rhc-20'),
    $('#view-token .kicker').textContent);
  console.log('— phase 2: homepage —');
  const stats = H.computeStats(H.state.items, H.buildCollections(H.state.items), H.state.tokens);
  check('computeStats: 8 inscriptions', stats.inscriptions === 8, JSON.stringify(stats));
  check('computeStats: 2 collections derived', stats.collections === 2, JSON.stringify(stats));
  check('computeStats: 2 tokens in the data layer', stats.tokens === 2, JSON.stringify(stats));
  check('computeStats: 2 interactive apps', stats.apps === 2, JSON.stringify(stats));
  check('homepage tiles equal data-layer counts',
    Number($('#homeTiles [data-stat="inscriptions"]').textContent) === stats.inscriptions &&
    Number($('#homeTiles [data-stat="collections"]').textContent) === stats.collections &&
    Number($('#homeTiles [data-stat="tokens"]').textContent) === stats.tokens &&
    Number($('#homeTiles [data-stat="apps"]').textContent) === stats.apps);
  check('homepage source note admits sample data', $('#homeSrcNote').textContent.includes('sample'));
  const rail = document.querySelectorAll('#featuredRail .card');
  check('featured rail renders 5 cards', rail.length === 5, 'rail=' + rail.length);
  check('featured rail leads with an HTML app',
    rail.length > 0 && H.SAMPLE_INSCRIPTIONS.find(x => x.id === Number(rail[0].dataset.id)).kind === 'html');

  console.log('— phase 2: collections —');
  const cols = H.buildCollections(H.state.items);
  const kat = cols.find(c => c.name === 'Killah Audio Tools');
  check('derived collections: Killah Audio Tools has 2 members', !!kat && kat.items.length === 2);
  check('derived collections: KAT creator read from the records', !!kat && kat.creator === H.SAMPLE_INSCRIPTIONS[0].creator);
  check('derived collections: KAT royalty 1000 bps from member records', !!kat && kat.royaltyBps === 1000);
  check('derived collections: keyless group honestly sourced (no key claimed)', !!kat && kat.source === 'members' && kat.id === null);
  const neon = cols.find(c => c.name === 'Neon Skyline — Single');
  check('derived collections: edition info (1 editioned member, largest size 100)',
    !!neon && neon.editionedMembers === 1 && neon.maxEditionSize === 100);
  check('collections list renders both collections', document.querySelectorAll('#collectionsList [data-col]').length === 2);
  H.openCollection('name:Killah Audio Tools');
  check('collection detail lists member DMT-808', $('#collectionDetailBody').innerHTML.includes('DMT-808 Pocket Drum Machine'));
  check('collection detail admits no key inscription in this data set',
    $('#collectionDetailBody').innerHTML.includes('no key inscription in this data set'));
  check('collection detail renders the 2 member cards', document.querySelectorAll('#colMembers .card').length === 2);

  console.log('— phase 2: collection create payload (spec §6.1) —');
  $('#cName').value = 'Test Collection';
  $('#cRoyalty').value = '10';
  $('#cRecipient').value = H.SAMPLE_INSCRIPTIONS[0].creator;
  $('#colPrepareBtn').click();
  check('collection payload prepared', !!(H.state.col && H.state.col.payload));
  const colUri = H.state.col.payload ? hexToStr(H.state.col.payload.data) : '';
  const colJson = JSON.parse(decodeURIComponent(colUri.slice(colUri.indexOf(',') + 1)));
  check('collection op p is rtbnxh', colJson.p === 'rtbnxh', colJson.p);
  check('collection op is collection', colJson.op === 'collection');
  check('collection op name matches the form', colJson.name === 'Test Collection');
  check('collection op royalty_bps = 1000 for 10%', colJson.royalty_bps === 1000, String(colJson.royalty_bps));
  check('collection op recipient matches the form', colJson.royalty_recipient === H.SAMPLE_INSCRIPTIONS[0].creator);
  check('collection payload is an application/json data URI', colUri.startsWith('data:application/json'));
  check('collection send stays disabled without a wallet', $('#colSendBtn').disabled === true);
  $('#cRoyalty').value = '30';
  $('#colPrepareBtn').click();
  check('royalty over the 25% protocol cap rejected', !H.state.col.payload && $('#colMsg').classList.contains('err'));
  const cvBad = H.validateCollectionCreate({ name: 'x'.repeat(65), royaltyPct: '10', recipient: H.SAMPLE_INSCRIPTIONS[0].creator });
  check('name over 64 chars rejected (§6.1)', !cvBad.ok);

  console.log('— phase 2: tokens —');
  check('token list renders both tokens from the data layer', document.querySelectorAll('#tokensList [data-tick]').length === 2);
  check('token list shows drumpad', $('#tokensList').innerHTML.includes('drumpad'));
  const tok0 = H.state.tokens.find(t => t.tick === 'drumpad');
  const vb = H.verifyTokenBinding(tok0, H.state.items);
  check('drumpad binding verifies from the records', vb.valid === true, JSON.stringify(vb.checks));
  check('binding resolves the bound app to inscription #1042', !!vb.app && vb.app.id === 1042);
  const forged = Object.assign({}, tok0, { appId: '0xdeadbeef' + '0'.repeat(56) });
  check('binding check rejects a nonexistent app (computed, not hardcoded)',
    H.verifyTokenBinding(forged, H.state.items).valid === false);
  const stolen = Object.assign({}, tok0, { deployer: '0x1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5' });
  check('binding check rejects a deployer who did not own the app',
    H.verifyTokenBinding(stolen, H.state.items).valid === false);
  H.openToken('drumpad');
  const td = $('#tokenDetailBody').innerHTML;
  check('token detail shows the deploy JSON', td.includes('"rtbnxh-20"') && td.includes('"deploy"'));
  check('token detail links the bound app by title', td.includes('DMT-808 Pocket Drum Machine'));
  check('token detail shows minted vs max from the record',
    td.includes((45000).toLocaleString()) && td.includes((21000000).toLocaleString()));
  check('token detail shows the computed verification checks', td.includes('App-binding verification'));
  const derived = H.deriveTokensFromItems(H.state.items);
  check('live derivation finds no tokens in a deploy-free record set', Array.isArray(derived) && derived.length === 0);

  console.log('— phase 2: ownership verification —');
  const ownerB = H.SAMPLE_INSCRIPTIONS.find(x => x.id === 987).owner;
  const mine = H.ownedBy(ownerB);
  check('ownedBy(fixture address) returns exactly #1033 and #987',
    mine.length === 2 && mine.map(x => x.id).sort((a, b) => a - b).join(',') === '987,1033',
    mine.map(x => x.id).join(','));
  H.state.wallet.account = ownerB;
  H.updateWalletUI();
  check('Mine view lists the 2 owned inscriptions', document.querySelectorAll('#mineList .card').length === 2,
    'cards=' + document.querySelectorAll('#mineList .card').length);
  H.openDetail(1033);
  check('detail shows the verified-owner badge for the record owner', $('#detailBody').innerHTML.includes('Verified owner'));
  H.openDetail(1024);
  check('detail shows NO badge when the record owner differs', !$('#detailBody').innerHTML.includes('Verified owner'));
  H.state.wallet.account = '0x0000000000000000000000000000000000000001';
  H.updateWalletUI();
  check('Mine view is honestly empty for an address that owns nothing',
    document.querySelectorAll('#mineList .card').length === 0 && !!$('#mineEmpty'));
  H.state.wallet.account = null;
  H.updateWalletUI();
  check('Mine view prompts to connect when no wallet is connected', $('#mineBody').innerHTML.includes('No wallet connected'));

  console.log('— phase 2 expansion: nav + config slots —');
  check('nav carries all 13 views', document.querySelectorAll('.tab').length === 13,
    'tabs=' + document.querySelectorAll('.tab').length);
  check('service slots ship honestly empty (market/bridge/monitor/faucet unconfigured)',
    H.CHAIN_CONFIG.marketAddress === '' && H.CHAIN_CONFIG.bridgeApiUrl === '' &&
    H.CHAIN_CONFIG.txMonitorUrl === '' && H.CHAIN_CONFIG.faucetUrl === '' && H.CHAIN_CONFIG.rtbnxhTokenAddress === '');
  check('token logo embedded as a PNG data URI', H.TOKEN_LOGO_URI.startsWith('data:image/png;base64,') && H.TOKEN_LOGO_URI.length > 100000,
    'len=' + H.TOKEN_LOGO_URI.length);
  check('header brand mark uses the token logo', ($('#brandMark').getAttribute('src') || '').startsWith('data:image/png;base64,'));

  console.log('— phase 2 expansion: market settlement (spec §8.2, contract-exact) —');
  check('data layer carries 3 sample listings with resolved items',
    H.state.listings.length === 3 && H.state.listings.every(l => !!l.item),
    'listings=' + H.state.listings.length);
  check('market list renders all 3 listings', document.querySelectorAll('#marketList [data-listing]').length === 3);
  check('market source note admits sample listings', $('#marketSrcNote').textContent.includes('Sample listings'));
  const s1 = H.settlement(H.ethToWei('1.25'), 1000);
  check('settlement 1.25 ETH @10%: royalty is exactly 0.125 ETH in wei', String(s1.royalty) === '125000000000000000', String(s1.royalty));
  check('settlement 1.25 ETH @10%: protocol fee is exactly 2% in wei', String(s1.fee) === '25000000000000000', String(s1.fee));
  check('settlement 1.25 ETH @10%: seller remainder is exact', String(s1.seller) === '1100000000000000000', String(s1.seller));
  check('settlement parts sum back to the price', String(s1.royalty + s1.fee + s1.seller) === String(s1.price));
  const s2 = H.settlement(H.ethToWei('0.42'), 0);
  check('settlement with no royalty: royalty 0, fee exact, seller exact',
    String(s2.royalty) === '0' && String(s2.fee) === '8400000000000000' && String(s2.seller) === '411600000000000000',
    String(s2.fee) + '/' + String(s2.seller));
  check('PROTOCOL_FEE_BPS mirrors the contract constant (200)', H.PROTOCOL_FEE_BPS === 200);
  H.openListing(2);
  const md = $('#marketDetail').textContent;
  check('listing detail shows the settlement breakdown', md.includes('Settlement') && md.includes('Protocol fee (2%'));
  check('listing detail shows the price in wei', md.includes('1250000000000000000 wei'));
  check('prepared tx carries the exact listing-id calldata word',
    $('#mktTxBox').textContent.includes('0x' + '0'.repeat(63) + '2'));
  check('buy gate without a wallet says connect first', $('#mktGate').textContent.includes('Connect a wallet to buy'));
  check('buy button disabled without a wallet', $('#mktBuyBtn').disabled === true);
  const intent = H.buildOfferIntent(H.state.listings.find(l => l.listingId === 2), '0.5', null);
  check('offer intent is an honest signed-message text',
    intent.includes('SIGNED OFFER INTENT') && intent.includes('inscription #987') && intent.includes('0.5 ETH') && intent.includes('moves no funds'),
    intent.split('\n')[0]);
  $('#offerAmt').value = '0.5';
  $('#offerBtn').click();
  await new Promise(r => setTimeout(r, 30));
  check('unsigned offer shows the exact intent and demands a wallet signature',
    $('#offerOut').textContent.includes('SIGNED OFFER INTENT') && $('#offerOut').textContent.includes('Connect a wallet to sign'));

  console.log('— phase 2 expansion: swap quotes (contract formula) —');
  check('getAmountOut mirrors RtbnxhLibrary exactly (100 in, 1000/4000 reserves -> 362)',
    String(H.getAmountOut(100n, 1000n, 4000n)) === '362', String(H.getAmountOut(100n, 1000n, 4000n)));
  check('getAmountOut accepts decimal-string inputs identically', String(H.getAmountOut('100', '1000', '4000')) === '362');
  const fixturePool = { id: 'fx', tokenA: 'AAA', tokenB: 'BBB', reserveA: '1000', reserveB: '4000', decA: 0, decB: 0 };
  const q1 = H.quoteSwap(fixturePool, 'AAA', '100', 50);
  check('quoteSwap fixture: amountOut 362', !!q1 && String(q1.amountOut) === '362', q1 && String(q1.amountOut));
  check('quoteSwap fixture: minOut at 0.5% slippage is 360', !!q1 && String(q1.minOut) === '360', q1 && String(q1.minOut));
  const q2 = H.quoteSwap(fixturePool, 'BBB', '100', 0);
  check('quoteSwap reverse direction: 100 BBB -> 24 AAA', !!q2 && String(q2.amountOut) === '24', q2 && String(q2.amountOut));
  check('swap selects offer ETH + both sample tokens', $('#swFrom').options.length === 3 && $('#swTo').options.length === 3);
  $('#swFrom').value = 'ETH'; $('#swTo').value = 'drumpad'; $('#swAmt').value = '1'; $('#swSlip').value = '0.5';
  H.swapRecheck();
  const expected = H.quoteSwap(H.findPool('ETH', 'drumpad'), 'ETH', '1', 50);
  check('swap UI quote equals the direct formula quote',
    !!H.state.swp.quote && !!expected && String(H.state.swp.quote.amountOut) === String(expected.amountOut),
    H.state.swp.quote && String(H.state.swp.quote.amountOut));
  check('swap UI shows minimum received', $('#swQuote').textContent.includes('Minimum received'));
  check('swap execution gate names the independent-review condition', $('#swGate').textContent.includes('pending independent review'));
  $('#swFrom').value = 'drumpad'; $('#swTo').value = 'grape_synth';
  H.swapRecheck();
  check('no-pool pair says so and quotes nothing',
    H.state.swp.quote === null && $('#swQuote').textContent.includes('No pool exists'),
    $('#swQuote').textContent.slice(0, 60));

  console.log('— phase 2 expansion: bridge —');
  H.renderBridge();
  const brg = $('#bridgeBody').textContent;
  check('bridge names the ADR-001 parent (Arbitrum One)', brg.includes('Arbitrum One'));
  check('bridge renders both directions', brg.includes('Deposit') && brg.includes('Withdraw'));
  check('bridge deposit flow includes the retryable ticket', brg.includes('retryable ticket'));
  check('bridge states the ADR-001 challenge values (~6.4 days / ~13 days)',
    brg.includes('6.4 days') && brg.includes('13 days'));
  check('bridge honestly states it activates at rollup deployment', brg.includes('activates when the RTBNXH rollup is deployed'));
  document.querySelector('#brgSeg [data-dir="withdraw"]').click();
  check('withdraw direction renders the challenge-period step',
    H.state.brg.direction === 'withdraw' && $('#bridgeBody').textContent.includes('challenge period'));
  document.querySelector('#brgSeg [data-dir="deposit"]').click();
  $('#brgHash').value = '0x' + 'a'.repeat(64);
  await H.bridgeLookup();
  check('bridge lookup without a tracker confesses instead of fabricating',
    $('#brgMsg').textContent.includes('not configured') && $('#brgMsg').textContent.includes('will not fabricate a status'));

  console.log('— phase 2 expansion: governance —');
  const alloc100 = H.allocationTable(100);
  check('allocation at FOUNDER_BPS=100 sums to exactly 21,000,000', String(alloc100.sum) === '21000000', String(alloc100.sum));
  check('founder at 1% is exactly 210,000', String(alloc100.rows.find(r => r.key === 'founder').amount) === '210000');
  check('ecosystem at 1% founder is the exact remainder 8,190,000', String(alloc100.rows.find(r => r.key === 'ecosystem').amount) === '8190000');
  const alloc50 = H.allocationTable(50);
  check('allocation at 0.5% founder still sums to exactly 21,000,000', String(alloc50.sum) === '21000000', String(alloc50.sum));
  check('founder at 0.5% is 105,000 and the freed share lands in Ecosystem (8,295,000)',
    String(alloc50.rows.find(r => r.key === 'founder').amount) === '105000' &&
    String(alloc50.rows.find(r => r.key === 'ecosystem').amount) === '8295000');
  const gov = $('#govBody').textContent;
  check('governance shows the 21,000,000 cap', gov.includes('21,000,000'));
  check('governance labels the founder % as the pending owner call', gov.includes('pending final call') && gov.includes('FOUNDER_BPS'));
  check('governance explains vesting (12-month cliff) and ERC20Votes delegation',
    gov.includes('12-month cliff') && gov.includes('ERC20Votes'));
  check('governance header carries the token logo', ($('#govBody img.toklogo') || {}).src !== undefined &&
    $('#govBody img.toklogo').src.startsWith('data:image/png;base64,'));
  $('#govDelegatee').value = H.SAMPLE_INSCRIPTIONS[0].creator;
  H.delegatePrepare();
  check('delegate action is wallet-gated and shows the exact call',
    $('#govDelegateOut').textContent.includes('delegate(address)') && $('#govDelegateOut').textContent.includes('Connect a wallet'));

  console.log('— phase 2 expansion: developers + faucet —');
  const dev = $('#devBody').textContent;
  check('developers table carries the live reference config', dev.includes('Robinhood Chain') && dev.includes('4663'));
  check('developers table refuses to invent the RTBNXH chain ID', dev.includes('Not yet assigned'));
  check('developers page includes the EIP-3085 add-network example', dev.includes('wallet_addEthereumChain'));
  check('developers page documents the local devnet (31337)', dev.includes('31337'));
  check('CHAIN_CONFIG carries the proposed testnet (782694 / Arbitrum Sepolia, URLs unconfigured)',
    H.CHAIN_CONFIG.testnet && H.CHAIN_CONFIG.testnet.chainId === 782694 &&
    H.CHAIN_CONFIG.testnet.chainIdHex === '0xbf166' &&
    H.CHAIN_CONFIG.testnet.parentChain.chainId === 421614 &&
    H.CHAIN_CONFIG.testnet.nativeCurrency.symbol === 'ETH' &&
    H.CHAIN_CONFIG.testnet.rpcUrls.length === 0 && H.CHAIN_CONFIG.testnet.blockExplorerUrls.length === 0 &&
    H.CHAIN_CONFIG.testnet.indexerApiUrl === '' && H.CHAIN_CONFIG.testnet.faucetUrl === '');
  check('developers table shows the testnet as proposed, not yet deployed',
    dev.includes('RTBNXH Testnet') && dev.includes('782694') && dev.includes('PROPOSED — not yet deployed'));
  $('#faucetAddr').value = H.SAMPLE_INSCRIPTIONS[0].creator;
  await H.faucetRequest();
  check('faucet unconfigured state is honest (nothing sent, devnet path given)',
    $('#faucetMsg').textContent.includes('No faucet service is configured') && $('#faucetMsg').textContent.includes('pre-funded'));
  $('#faucetAddr').value = '0x123';
  await H.faucetRequest();
  check('faucet rejects a malformed address', $('#faucetMsg').textContent.includes('40 hex'));

  console.log('— phase 2 expansion: network statistics —');
  await H.renderNetwork();
  const net = $('#networkBody').textContent;
  check('network view labels its data-layer source honestly', net.includes('bundled sample records') && net.includes('tx-monitor not configured'));
  check('network view latest block equals the data layer maximum (812,402)', net.includes('812,402'));
  check('network view counts match the data layer', net.includes('Inscriptions') && net.includes('Active listings'));
  check('network view shows the testnet as proposed, not yet deployed',
    net.includes('782694') && net.includes('PROPOSED, not yet deployed') && net.includes('Arbitrum Sepolia'));

  console.log('— phase 2 expansion: wallet view —');
  await H.renderWallet();
  check('wallet view prompts to connect when disconnected', $('#walletBody').textContent.includes('No wallet connected'));
  H.state.wallet.account = ownerB;
  H.state.wallet.chainId = 4663;
  await H.renderWallet();
  const wal = $('#walletBody').textContent;
  check('wallet view shows the connected address', wal.includes(ownerB));
  check('wallet view history lists this address\'s records (#987 held)', wal.includes('#987') && wal.includes('currently held'));
  check('wallet view confesses the token is not deployed yet', wal.includes('not deployed yet'));
  H.state.wallet.account = null;
  H.state.wallet.chainId = null;
  H.updateWalletUI();

  console.log('— phase 6 (WS4): creator profile derivation —');
  const creatorAddr = H.SAMPLE_INSCRIPTIONS[0].creator;
  const prof = H.deriveCreatorProfile(creatorAddr);
  check('creator profile: all 8 sample inscriptions attributed to their creator', prof.created.length === 8, 'created=' + prof.created.length);
  check('creator profile: apps are exactly the 2 HTML inscriptions', prof.apps.length === 2 && prof.apps.every(x => x.kind === 'html'), 'apps=' + prof.apps.length);
  check('creator profile: both sample collections attributed', prof.collections.length === 2, 'cols=' + prof.collections.length);
  check('creator profile: both sample tokens attributed to their deployer', prof.tokens.length === 2, 'tokens=' + prof.tokens.length);
  check('creator profile: currently-owned count derived (5 of 8)', prof.owned.length === 5, 'owned=' + prof.owned.length);
  check('creator profile: royalty listings are the 2 naming the creator as recipient', prof.royaltyListings.length === 2, 'rl=' + prof.royaltyListings.length);
  check('creator profile: at-asking royalty total is exact (0.008 + 0.125 = 0.133 ETH)',
    String(prof.royaltyAtAskingWei) === '133000000000000000', String(prof.royaltyAtAskingWei));
  check('creator profile: recorded earnings honestly null (no settled-sale records in the data layer)',
    prof.royaltyEarnedWei === null);
  const nobody = H.deriveCreatorProfile('0x0000000000000000000000000000000000000001');
  check('creator profile: unknown address derives an empty profile, not an error',
    nobody.created.length === 0 && nobody.collections.length === 0 && String(nobody.royaltyAtAskingWei) === '0');
  H.openCreator(creatorAddr);
  const cb = $('#creatorBody');
  check('creator view shows the full address', cb.textContent.includes(creatorAddr));
  check('creator view renders the works grid (8 cards)', document.querySelectorAll('#creatorWorks .card').length === 8,
    'cards=' + document.querySelectorAll('#creatorWorks .card').length);
  check('creator view states earnings are not derivable', cb.textContent.includes('Not derivable from available data'));
  check('creator view labels at-asking figures as computed, not settled', cb.textContent.includes('computed, not settled'));
  check('creator view is a view, not a 14th nav tab', document.querySelectorAll('.tab').length === 13);
  H.openDetail(1042);
  check('detail links the creator address to the creator page', !!document.querySelector('#detailBody [data-creator]'));
  document.querySelector('#detailBody [data-creator]').click();
  check('creator link navigates to the creator view', $('#view-creator').classList.contains('sel'));

  console.log('— phase 6 (WS6): licence vs ownership —');
  const licNone = H.licenseOfItem(H.state.items.find(x => x.id === 1042));
  check('licence: sample work with no declared terms derives null terms', licNone.license === null && licNone.source === null);
  H.openDetail(1042);
  check('detail states "No licence terms declared" when the records declare none',
    $('#detailBody').textContent.includes('No licence terms declared'));
  check('detail carries the ownership-is-not-copyright explainer',
    $('#detailBody').textContent.includes('not the copyright'));
  const keyOp = { p: 'rtbnxh', op: 'collection', name: 'Licensed Set', royalty_bps: 500, royalty_recipient: creatorAddr,
    license: 'CC-BY-4.0', license_terms_uri: 'https://example.org/terms', contact: 'creator@example.org' };
  const keyItem = { id: 2001, title: 'Licensed Set — key', kind: 'json', workType: 'Text',
    dataUri: 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(keyOp)),
    owner: creatorAddr, creator: creatorAddr, block: 900000, tx: '0x' + 'ab'.repeat(32), collection: null, edition: null, royaltyBps: null };
  const memberItem = { id: 2002, title: 'Licensed Work', kind: 'text', workType: 'Text',
    dataUri: 'data:text/plain;charset=utf-8;parent=' + keyItem.tx + ',hello',
    owner: creatorAddr, creator: creatorAddr, block: 900001, tx: '0x' + 'cd'.repeat(32), collection: null, edition: null, royaltyBps: null };
  const savedItems = H.state.items;
  H.state.items = [keyItem, memberItem];
  const licCols = H.buildCollections(H.state.items);
  const licCol = licCols.find(c => c.name === 'Licensed Set');
  check('licence: collection key fields parsed (license / terms URI / contact)',
    !!licCol && licCol.license === 'CC-BY-4.0' && licCol.licenseTermsUri === 'https://example.org/terms' && licCol.contact === 'creator@example.org',
    licCol ? String(licCol.license) : 'no collection');
  const licMember = H.licenseOfItem(memberItem);
  check('licence: member inherits the collection key terms via ;parent=',
    licMember.license === 'CC-BY-4.0' && /collection key/.test(licMember.source || ''), licMember.source);
  H.openCollection(keyItem.tx);
  check('collection detail renders the declared licence', $('#collectionDetailBody').textContent.includes('CC-BY-4.0'));
  check('collection detail renders the declared contact', $('#collectionDetailBody').textContent.includes('creator@example.org'));
  H.state.items = savedItems;
  $('#cName').value = 'Licensed Via Form';
  $('#cRoyalty').value = '5';
  $('#cRecipient').value = creatorAddr;
  $('#cLicense').value = 'MIT';
  $('#cLicenseTerms').value = '';
  $('#cContact').value = '';
  $('#colPrepareBtn').click();
  const licUri = H.state.col && H.state.col.payload ? hexToStr(H.state.col.payload.data) : '';
  const licJson = JSON.parse(decodeURIComponent(licUri.slice(licUri.indexOf(',') + 1)));
  check('collection wizard carries license into the op only when set',
    licJson.license === 'MIT' && !('license_terms_uri' in licJson) && !('contact' in licJson), JSON.stringify(Object.keys(licJson)));
  $('#cLicense').value = ''; $('#cLicenseTerms').value = ''; $('#cContact').value = '';
  $('#colPrepareBtn').click();
  const plainUri = H.state.col && H.state.col.payload ? hexToStr(H.state.col.payload.data) : '';
  const plainJson = JSON.parse(decodeURIComponent(plainUri.slice(plainUri.indexOf(',') + 1)));
  check('collection wizard omits licence fields entirely when unset', !('license' in plainJson));

  console.log('— phase 6 (WS4): marketplace search / filter / sort —');
  const all3 = H.filterListings(H.state.listings, { q: '', kind: 'all', col: 'all', sort: 'listing' });
  check('market filter: defaults return all 3 listings in listing order',
    all3.length === 3 && all3.map(l => l.listingId).join(',') === '1,2,3');
  check('market filter: text search matches a title', H.filterListings(H.state.listings, { q: 'neon', kind: 'all', col: 'all', sort: 'listing' }).map(l => l.listingId).join(',') === '1');
  check('market filter: text search matches an inscription number', H.filterListings(H.state.listings, { q: '#987', kind: 'all', col: 'all', sort: 'listing' }).map(l => l.listingId).join(',') === '2');
  check('market filter: app type matches nothing (no HTML work is listed in the samples)',
    H.filterListings(H.state.listings, { q: '', kind: 'app', col: 'all', sort: 'listing' }).length === 0);
  check('market filter: audio type = the audio listing only', H.filterListings(H.state.listings, { q: '', kind: 'audio', col: 'all', sort: 'listing' }).map(l => l.listingId).join(',') === '2');
  check('market filter: image type = both cover listings', H.filterListings(H.state.listings, { q: '', kind: 'image', col: 'all', sort: 'listing' }).map(l => l.listingId).join(',') === '1,3');
  check('market filter: collection filter matches by collection name',
    H.filterListings(H.state.listings, { q: '', kind: 'all', col: 'Neon Skyline — Single', sort: 'listing' }).map(l => l.listingId).join(',') === '1');
  check('market filter: "__none__" matches listings with no collection',
    H.filterListings(H.state.listings, { q: '', kind: 'all', col: '__none__', sort: 'listing' }).map(l => l.listingId).join(',') === '2,3');
  check('market filter: price ascending is exact (0.08, 0.42, 1.25)',
    H.filterListings(H.state.listings, { q: '', kind: 'all', col: 'all', sort: 'priceAsc' }).map(l => l.listingId).join(',') === '1,3,2');
  check('market filter: price descending is exact (1.25, 0.42, 0.08)',
    H.filterListings(H.state.listings, { q: '', kind: 'all', col: 'all', sort: 'priceDesc' }).map(l => l.listingId).join(',') === '2,3,1');
  check('market filter: sort by inscription number (987, 1024, 1031)',
    H.filterListings(H.state.listings, { q: '', kind: 'all', col: 'all', sort: 'number' }).map(l => l.listingId).join(',') === '2,1,3');
  H.state.mkt.q = 'no-such-work'; H.renderMarket();
  check('market UI: a search with no hits shows the honest no-match state',
    document.querySelectorAll('#marketList [data-listing]').length === 0 && !$('#marketNoMatch').classList.contains('hidden') &&
    $('#marketNoMatch').textContent.includes('No matches in indexed data'));
  H.state.mkt.q = ''; H.renderMarket();
  check('market UI: clearing the search restores all 3 listings and hides the no-match state',
    document.querySelectorAll('#marketList [data-listing]').length === 3 && $('#marketNoMatch').classList.contains('hidden'));
  const mktSearchEl = $('#mktSearch');
  mktSearchEl.value = 'fredericksburg';
  mktSearchEl.dispatchEvent(new window.Event('input', { bubbles: true }));
  check('market UI: the search input is wired to the filter', document.querySelectorAll('#marketList [data-listing]').length === 1);
  mktSearchEl.value = '';
  mktSearchEl.dispatchEvent(new window.Event('input', { bubbles: true }));
  check('market UI: collection select offers the listed collections plus (no collection)',
    Array.from($('#mktCollection').options).map(o => o.value).join('|') === 'all|Neon Skyline — Single|__none__',
    Array.from($('#mktCollection').options).map(o => o.value).join('|'));

  check('zero page script errors after all interactions', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\nRESULT: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total');
  window.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR:', e && e.message || e); process.exit(2); });
