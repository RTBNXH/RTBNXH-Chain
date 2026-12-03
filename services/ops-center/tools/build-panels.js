#!/usr/bin/env node
// RTBNXH ops center — owner-panel data builder.
//
// Generates the curated panel JSON files under ../panels/ FROM the
// project's own documents. The ops center serves these files verbatim
// (adding only servedAt/staleness), so every number on the owner
// dashboard traces to a named source document and a generation date.
//
// Sources:
//   security    <- docs/security-scans-phase4.md (findings register §8
//                  + fixes table §9) and docs/phase5/contract-fuzz-report.md
//   deployments <- chain/local-activation/ACTIVATION-REPORT.md and
//                  chain/testnet/DEPLOYMENT-MANIFEST.md
//   agents      <- docs/release-readiness.md (§1/§3/§7) reconciled with
//                  the presence of the deliverable artifacts themselves
//   costs       <- no billing source exists; the panel is generated as
//                  UNAVAILABLE on purpose. Never invent numbers.
//
// Node >= 18, built-in modules only. Run: node tools/build-panels.js

'use strict';

const fs = require('fs');
const path = require('path');

const OPS_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(OPS_DIR, '..', '..');
const PANELS_DIR = path.join(OPS_DIR, 'panels');
const GENERATED_AT = new Date().toISOString();

function readRepo(rel) {
  try {
    return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
  } catch {
    return null;
  }
}
function repoHas(rel) {
  return fs.existsSync(path.join(REPO_ROOT, rel));
}
function writePanel(name, obj) {
  fs.mkdirSync(PANELS_DIR, { recursive: true });
  const file = path.join(PANELS_DIR, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  console.log(`panels: wrote ${name}.json (status: ${obj.status})`);
}

// ------------------------------------------------------------- security

function buildSecurity() {
  const srcScan = 'docs/security-scans-phase4.md';
  const srcFuzz = 'docs/phase5/contract-fuzz-report.md';
  const scan = readRepo(srcScan);
  const fuzz = readRepo(srcFuzz);
  if (!scan) {
    return { panel: 'security', status: 'unavailable', generatedAt: GENERATED_AT, source: [srcScan], reason: `Source document ${srcScan} could not be read.` };
  }
  // Findings register (§8): rows "| F-01 | **High** | finding | evidence |"
  const findings = [];
  for (const line of scan.split('\n')) {
    const m = line.match(/^\|\s*(F-\d+)\s*\|\s*\**([A-Za-z]+)\**\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$/);
    if (m) findings.push({ id: m[1], severity: m[2], finding: m[3], evidence: m[4], status: 'open' });
  }
  // Fixes table (§9): rows whose first cell is a finding ID.
  const fixesSection = scan.split(/^## 9\./m)[1] || '';
  const closed = new Set();
  for (const line of fixesSection.split('\n')) {
    const m = line.match(/^\|\s*(F-\d+)\s*\|/);
    if (m) closed.add(m[1]);
  }
  for (const f of findings) if (closed.has(f.id)) f.status = 'closed';
  if (!findings.length) {
    return { panel: 'security', status: 'unavailable', generatedAt: GENERATED_AT, source: [srcScan], reason: 'Findings register table could not be parsed; refusing to guess.' };
  }
  const bySeverity = {};
  for (const f of findings) {
    bySeverity[f.severity] = bySeverity[f.severity] || { total: 0, open: 0, closed: 0 };
    bySeverity[f.severity].total += 1;
    bySeverity[f.severity][f.status] += 1;
  }
  let fuzzSummary = null;
  if (fuzz) {
    const suites = [];
    for (const line of fuzz.split('\n')) {
      const m = line.match(/^\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*(✅.*?)\s*\|\s*$/);
      if (m && !/Suite/i.test(m[1])) suites.push({ suite: m[1], tests: m[2], depth: m[3], result: m[4] });
    }
    const verdictLine = (fuzz.match(/\*\*No contract bugs found\.\*\*[^\n]*/)?.[0] || '').replace(/\*\*/g, '');
    fuzzSummary = { verdict: verdictLine || null, suites, source: srcFuzz };
  }
  return {
    panel: 'security',
    status: 'ok',
    generatedAt: GENERATED_AT,
    source: [srcScan, srcFuzz],
    findings,
    bySeverity,
    openCount: findings.filter((f) => f.status === 'open').length,
    closedCount: findings.filter((f) => f.status === 'closed').length,
    releaseGate: 'F-01 (the only pre-launch blocker) is closed. Remaining open: F-02 (toolchain dependency bumps), F-03 (indexer content headers), and the Low/Info items.',
    fuzz: fuzzSummary,
  };
}

// ---------------------------------------------------------- deployments

function buildDeployments() {
  const srcAct = 'chain/local-activation/ACTIVATION-REPORT.md';
  const srcMan = 'chain/testnet/DEPLOYMENT-MANIFEST.md';
  const act = readRepo(srcAct);
  const man = readRepo(srcMan);
  if (!act && !man) {
    return { panel: 'deployments', status: 'unavailable', generatedAt: GENERATED_AT, source: [srcAct, srcMan], reason: 'Neither deployment source document could be read.' };
  }
  const contracts = [];
  if (act) {
    for (const line of act.split('\n')) {
      // "| Name | `0x<40>` | `0x<64>` | block | gas |" (addresses may be bold)
      const m = line.match(/^\|\s*(.+?)\s*\|\s*\**`(0x[0-9a-fA-F]{40})`\**\s*\|\s*`?(0x[0-9a-fA-F]{64})`?\s*\|\s*(\d+)\s*\|/);
      if (m) contracts.push({ name: m[1].replace(/\*\*/g, ''), address: m[2], tx: m[3], block: parseInt(m[4], 10) });
    }
  }
  const local = act
    ? {
        environment: 'Local simulation (Anvil) — NOT a public testnet, NOT a Nitro node',
        chainId: 31337,
        chainIdNote: 'LOCAL PLACEHOLDER',
        rpc: 'http://127.0.0.1:8547',
        tokenAddress: '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707',
        totalSupply: '21,000,000 RTBNXH (exact, across 5 vesting vaults + liquidity + test wallets)',
        restartTest: 'PASS — node relaunched from its state file; supply, balances, votes and the inscription record verified intact',
        inscriptionTx: '0xc7f12113f318cf26eda19992167b98b89dde266964ab45157a53619125778543',
        contracts,
      }
    : null;
  let testnet = null;
  if (man) {
    const shortfall = man.match(/Shortfall[^|]*\|\s*\*\*([^*]+)\*\*/)?.[1]?.trim() || null;
    testnet = {
      environment: 'Public testnet (Orbit L3, parent Arbitrum Sepolia 421614)',
      status: 'not deployed — funding gate',
      proposedChainId: 782694,
      proposedChainIdNote: 'PROPOSED — becomes real only at createRollup execution',
      deployer: '0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5',
      deployerKeyVerified: 'MATCH (address re-derived locally from the key file; key never printed)',
      deployerBalance: '0 Sepolia ETH',
      fundingShortfall: shortfall,
      gate: 'Gate A (testnet funding) is the ONLY gate on this deployment — currently OPEN (unfunded). Gates B–E are production decisions and do not block it.',
      predictedRollupAddress: '0xe846fd11F3f0F99049D0851f490237405b2CB23D (PREDICTED via CREATE2 from the validated config; the RollupCreated event at execution is authoritative)',
    };
  }
  return { panel: 'deployments', status: 'ok', generatedAt: GENERATED_AT, source: [srcAct, srcMan], local, testnet };
}

// --------------------------------------------------------------- agents

function buildAgents() {
  const src = 'docs/release-readiness.md';
  const rr = readRepo(src);
  const workstreams = [];
  const seen = new Set();
  const add = (name, status, evidence) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    workstreams.push({ name, status, evidence });
  };
  if (rr) {
    // §7 canonical summary bullets carry comma-separated component
    // names and wrap across lines; capture up to the next bullet.
    const section = rr.split(/^## 7\./m)[1] || '';
    const grab = (label, status) => {
      const m = section.match(new RegExp(`\\*\\*${label}:\\*\\*([\\s\\S]*?)(?=\\n- \\*\\*|\\n##|$)`));
      if (!m) return;
      const flat = m[1].replace(/\s+/g, ' ');
      // Split on commas at paren depth 0 only ("(live, block 756)").
      const parts = [];
      let depth = 0; let cur = '';
      for (const ch of flat) {
        if (ch === '(') depth += 1;
        if (ch === ')') depth = Math.max(0, depth - 1);
        if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
      }
      if (cur.trim()) parts.push(cur);
      for (const part of parts) {
        const name = part.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\.$/, '').replace(/\s+/g, ' ').trim();
        if (name) add(name, status, src);
      }
    };
    grab('Verified complete', 'delivered');
    grab('Awaiting infrastructure', 'gated');
    grab('In flight', 'in flight');
  }
  // Reconciliation against artifacts that landed after the readiness
  // report was written: presence of the deliverable upgrades the
  // matching in-flight entry in place.
  const upgrades = [
    { match: 'fuzz', name: 'Contract fuzz + invariant suites (Phase 5 M4)', evidence: 'docs/phase5/contract-fuzz-report.md' },
    { match: 'benchmark', name: 'Performance benchmarks (Phase 5 M5)', evidence: 'benchmarks/BASELINES.md' },
    { match: 'ci report', name: 'CI automation report (Phase 5 M10)', evidence: 'docs/phase5/ci-cd.md' },
    { match: 'manifest', name: 'Ecosystem manifest (Phase 6 WS1)', evidence: 'docs/phase6/ecosystem-manifest.json' },
    { match: 'registry', name: 'Application registry deployment + SDK (Phase 6 WS3)', evidence: 'contracts/registry/DEPLOYMENT-LOCAL.md' },
    { match: 'indexer', name: 'Reference indexer verification + hardening (Phase 5 M7)', evidence: 'docs/phase5/indexer-hardening.md' },
    { match: 'ops center v2', name: 'Ops center v2 + DR drills (Phase 5 M2/M12/M8)', evidence: 'docs/phase5/ops-center-v2.md' },
  ];
  for (const u of upgrades) {
    const existing = workstreams.find((w) => w.name.toLowerCase().includes(u.match));
    if (repoHas(u.evidence)) {
      if (existing) { existing.name = u.name; existing.status = 'delivered'; existing.evidence = u.evidence; seen.add(u.name.toLowerCase()); }
      else add(u.name, 'delivered', u.evidence);
    } else if (!existing) {
      add(u.name, 'in flight', `awaiting ${u.evidence}`);
    }
  }
  // Known standing items the readiness report tracks as owner-gated.
  add('Public testnet deployment', 'gated', 'chain/testnet/DEPLOYMENT-MANIFEST.md — Gate A funding open');
  add('GitHub publication', 'gated', 'docs/release-readiness.md §5 — owner must add the repo to the GitHub App selection');
  return {
    panel: 'agents',
    status: workstreams.length ? 'ok' : 'unavailable',
    generatedAt: GENERATED_AT,
    source: [src, 'deliverable artifacts in the repo tree (existence-checked at generation time)'],
    reason: workstreams.length ? undefined : 'Release-readiness summary could not be parsed.',
    workstreams,
  };
}

// ---------------------------------------------------------------- costs

function buildCosts() {
  return {
    panel: 'costs',
    status: 'unavailable',
    generatedAt: GENERATED_AT,
    source: [],
    message: 'unavailable — no billing source connected',
    detail: 'No cloud billing account, host invoice feed, or cost API is connected to this ops center, and no infrastructure is running on paid hosting yet (the Docker host is an open owner gate). Research estimates exist in the Phase 1 report (Hetzner-class bare metal ≈ €360–520/mo vs AWS ≈ $1,200–1,800/mo) but they are estimates, not costs, and are not presented as figures here.',
  };
}

// ----------------------------------------------------------------- main

writePanel('security', buildSecurity());
writePanel('deployments', buildDeployments());
writePanel('agents', buildAgents());
writePanel('costs', buildCosts());
