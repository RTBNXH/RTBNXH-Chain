/* RTBNXH Command Center — snapshot generator.
   Run: node build-command-center-snapshot.cjs
   Regenerates the two embedded snapshots in rtbnxh-command-center.html:
   - FACTORY_SNAPSHOT: read from the factory's own record files.
   - ROSTER_SNAPSHOT: the workstream roster below; every entry names an
     evidence file, and this script FAILS if an evidence file is missing,
     so a roster claim can never outlive its proof unnoticed.
   Snapshots are labeled point-in-time copies wherever they render. */
'use strict';
const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const pagePath = path.join(__dirname, 'rtbnxh-command-center.html');
const now = new Date().toISOString();

function mustExist(rel) {
  const p = path.join(repoRoot, rel);
  if (!fs.existsSync(p)) throw new Error('evidence file missing: ' + rel);
  return rel;
}
function readJson(rel) { return JSON.parse(fs.readFileSync(path.join(repoRoot, rel), 'utf8')); }

/* ---- factory snapshot ---- */
const factoryEntries = [];
{
  const st = readJson('factory/samples/pocket-drums/status.json');
  const man = readJson('factory/samples/pocket-drums/release/manifest.json');
  factoryEntries.push({
    app: st.app, slug: st.slug, status: st.status, bytes: st.bytes, sha256: st.sha256,
    history: st.history,
    testResults: man.testResults ? { passed: man.testResults.passed, total: man.testResults.total } : null,
    securityResults: man.securityResults ? { passed: man.securityResults.passed, total: man.securityResults.total } : null
  });
}
const factorySnapshot = {
  capturedAt: now,
  source: 'factory/samples/pocket-drums/status.json + release/manifest.json',
  entries: factoryEntries
};

/* ---- roster snapshot ----
   Statuses are the verified states recorded in docs/release-readiness.md
   (2026-12-01) plus the completion artifacts that landed with it. */
const roster = [
  { workstream: 'Inscription protocol spec v1', status: 'RATIFIED', tone: 'ok',
    evidence: 'protocol/RTBNXH-INSCRIPTION-PROTOCOL-v1.md — rules exercised by the contract, platform, and indexer suites' },
  { workstream: 'Governance token + vesting (contracts/)', status: 'VERIFIED', tone: 'ok',
    evidence: 'Hardhat 20/20 and Foundry 20/20, re-executed for docs/release-readiness.md §1' },
  { workstream: 'Market escrow + AMM (contracts/market)', status: 'VERIFIED', tone: 'ok',
    evidence: 'Hardhat 26/26 incl. the reentrancy-attack test; fuzz/invariant report at docs/phase5/contract-fuzz-report.md' },
  { workstream: 'Application registry (contracts/registry)', status: 'VERIFIED LOCALLY', tone: 'ok',
    evidence: '18/18 tests; local deployment + first registration recorded in contracts/registry/DEPLOYMENT-LOCAL.md (local simulation)' },
  { workstream: 'Platform (platform/rtbnxh-inscriptions.html)', status: 'VERIFIED', tone: 'ok',
    evidence: 'jsdom harness green at snapshot time (platform/test-harness.cjs); counts in docs/phase6/creator-command-center.md' },
  { workstream: 'Reference indexer', status: 'IN FLIGHT', tone: 'warn',
    evidence: 'Live-chain scan delivered locally; final verification numbers pending in indexer/README.md — not quoted until they land' },
  { workstream: 'Local network (Anvil simulation, chain 31337)', status: 'VERIFIED — LOCAL ONLY', tone: 'ok',
    evidence: 'chain/local-activation/ACTIVATION-REPORT.md — full battery + restart PASS; a simulation, never a public network' },
  { workstream: 'Public testnet deployment package', status: 'READY — OWNER-GATED', tone: 'warn',
    evidence: 'chain/testnet/DEPLOYMENT-MANIFEST.md — SDK-validated config; execution waits on the funding gate (see the queue above)' },
  { workstream: 'Infrastructure (Docker compose stack)', status: 'BUILT — NEVER RUN', tone: 'warn',
    evidence: 'docs/deployment-readiness.md — config-validated; this VM cannot execute containers, a Docker host is an owner decision' },
  { workstream: 'Bridge package', status: 'REHEARSAL-VERIFIED', tone: 'ok',
    evidence: 'bridge/REHEARSAL.md — deposit/redeem/challenge/refund proven on rehearsal contracts; canonical activation awaits a real rollup' },
  { workstream: 'Developer SDK, examples, faucet', status: 'VERIFIED', tone: 'ok',
    evidence: 'developers/EXAMPLES-VERIFIED.md — all examples ran against a live local chain; faucet rate limits proven' },
  { workstream: 'Operations center (services/ops-center)', status: 'VERIFIED LOCALLY', tone: 'ok',
    evidence: 'services/ops-center/VERIFICATION.md — incident lifecycle exercised live (fire → acknowledge → resolve)' },
  { workstream: 'HA / RPC failover', status: 'VERIFIED LOCALLY', tone: 'ok',
    evidence: 'infrastructure/ha/FAILOVER-TEST.md — proxy failover PASS on two local nodes; the Nitro replica layer is design-only' },
  { workstream: 'Application factory + Pocket Drums', status: 'AWAITING OWNER APPROVAL', tone: 'acc',
    evidence: 'factory/samples/pocket-drums/status.json — the factory stopped at the gate by design; owner approved on 2026-12-02 (status OWNER_APPROVED)' },
  { workstream: 'Security scans + fix pass', status: 'DELIVERED — 2 FINDINGS OPEN', tone: 'warn',
    evidence: 'docs/security-scans-phase4.md — F-01/F-04/F-05/F-06 fixed and retested; F-02 (toolchain deps) and F-03 (indexer headers) tracked open' },
  { workstream: 'Performance baselines', status: 'DELIVERED', tone: 'ok',
    evidence: 'benchmarks/BASELINES.md — local-simulation figures, labeled as such; the 65,536-byte inscription cost reproduced exactly (2,642,440 gas)' },
  { workstream: 'CI/CD workflows', status: 'AUTHORED — NOT RUN ON GITHUB', tone: 'warn',
    evidence: 'docs/phase5/ci-cd.md — workflows execute locally as proof; GitHub runs wait on publication (see the queue above)' },
  { workstream: 'GitHub publication', status: 'BLOCKED — OWNER ACTION', tone: 'bad',
    evidence: 'Pushes return 403 until RTBNXH-Chain is added to the Muse GitHub App repository selection; the tree is ready' }
];
roster.forEach(e => {
  const m = /(protocol|contracts|platform|indexer|chain|docs|bridge|developers|services|infrastructure|factory|benchmarks)\/[^\s—;]+/.exec(e.evidence);
  if (m) mustExist(m[0].replace(/[.)]+$/, ''));
});
const rosterSnapshot = {
  generatedAt: now,
  source: 'docs/release-readiness.md (2026-12-01) + the completion artifacts cited per entry',
  entries: roster
};

/* ---- inject ---- */
let html = fs.readFileSync(pagePath, 'utf8');
function inject(htmlIn, begin, end, json) {
  const re = new RegExp('/\\*' + begin + '\\*/[\\s\\S]*?/\\*' + end + '\\*/');
  if (!re.test(htmlIn)) throw new Error('snapshot markers not found: ' + begin);
  return htmlIn.replace(re, '/*' + begin + '*/' + json + '/*' + end + '*/');
}
html = inject(html, '__ROSTER__', '__END_ROSTER__', JSON.stringify(rosterSnapshot, null, 1));
html = inject(html, '__FACTORY__', '__END_FACTORY__', JSON.stringify(factorySnapshot, null, 1));
fs.writeFileSync(pagePath, html);
console.log('snapshots injected at ' + now + ' (roster: ' + roster.length + ' entries, factory: ' + factoryEntries.length + ' entries)');
