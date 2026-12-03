#!/usr/bin/env node
// RTBNXH — Network Operations Center (Phase 2 §9; Phase 5 M2/M12 v2)
//
// AI-assisted operations center: read-only diagnostics ONLY.
//
// HARD ARCHITECTURE RULE: this service never executes infrastructure
// actions. It polls read-only endpoints, detects anomalies, opens
// incidents, attaches a documented recovery recommendation (runbook),
// and notifies via its UI/API/report. Every privileged action exists
// only as a recommendation labelled "OWNER AUTHORIZATION REQUIRED —
// not executed". The only writes this process makes are to its own
// data directory (incident log + generated reports).
//
// v2 (Phase 5 M2/M12) adds, without weakening the rule above:
//   - incident -> specialist task-assignment records (data/
//     assignments.jsonl): structured work orders a human acts on;
//   - a versioned recovery-action registry (recovery-actions.json)
//     classifying every runbook action AUTO-SAFE / OWNER-GATED /
//     NEVER-AUTO. The registry is READ to annotate recommendations;
//     it grants this service no execution path of any class —
//     test/no-exec.test.js proves no subprocess/exec/spawn primitive
//     exists anywhere in this service's code;
//   - owner dashboard panels (/api/panels/*) served from curated JSON
//     generated from the project's own documents by
//     tools/build-panels.js, each panel citing its source + date;
//     the infrastructure-costs panel is UNAVAILABLE by design (no
//     billing source is connected — no number is ever invented).
//
// Node >= 18, built-in modules only.

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------- config

const cfg = {
  port: int('PORT', 8790),
  rpcUrl: env('RPC_URL', 'http://127.0.0.1:8545'),
  expectedChainId: env('EXPECTED_CHAIN_ID', '') === '' ? null : parseInt(env('EXPECTED_CHAIN_ID', ''), 10),
  txMonitorUrl: env('TX_MONITOR_URL', 'http://127.0.0.1:8788'),
  indexerUrl: env('INDEXER_URL', ''), // optional; empty = not configured
  explorerUrl: env('EXPLORER_URL', ''), // optional; empty = not configured
  chainLabel: env('CHAIN_LABEL', 'RTBNXH local devnet'),
  pollMs: int('POLL_MS', 2000),
  rpcTimeoutMs: int('RPC_TIMEOUT_MS', 2500),
  // stall: head unchanged for this many polls -> WARN; twice -> CRIT
  stallWarnPolls: int('STALL_WARN_POLLS', 3),
  stallCritPolls: int('STALL_CRIT_POLLS', 6),
  indexerLagWarn: int('INDEXER_LAG_WARN', 50),
  indexerLagCrit: int('INDEXER_LAG_CRIT', 500),
  txFailWarnPct: int('TX_FAIL_WARN_PCT', 10),
  txFailCritPct: int('TX_FAIL_CRIT_PCT', 25),
  txFailMinSample: int('TX_FAIL_MIN_SAMPLE', 10),
  finalityLagWarn: int('FINALITY_LAG_WARN', 100),
  finalityLagCrit: int('FINALITY_LAG_CRIT', 1000),
  diskWarnPct: int('DISK_WARN_PCT', 80),
  diskCritPct: int('DISK_CRIT_PCT', 92),
  // hysteresis: a detector's state changes only after this many
  // consecutive polls agree on the new level (stall has its own built
  // in poll-count hysteresis on top of this).
  confirmPolls: int('CONFIRM_POLLS', 2),
  reportIntervalMs: int('REPORT_INTERVAL_MS', 24 * 60 * 60 * 1000),
  dataDir: env('DATA_DIR', path.join(__dirname, 'data')),
  panelsDir: env('PANELS_DIR', path.join(__dirname, 'panels')),
  registryFile: env('REGISTRY_FILE', path.join(__dirname, 'recovery-actions.json')),
  panelStaleHours: int('PANEL_STALE_HOURS', 48),
};

function env(name, dflt) {
  const v = process.env[name];
  return v === undefined || v === '' ? dflt : v;
}
function int(name, dflt) {
  const v = parseInt(process.env[name] || '', 10);
  return Number.isFinite(v) ? v : dflt;
}

const RUNBOOK_DIR = 'infrastructure/runbooks';
const RUNBOOKS = {
  restart: 'restart-services.md',
  sequencer: 'sequencer-outage.md',
  poster: 'batch-poster-failure.md',
  resync: 'resync-indexer.md',
  restoreDb: 'restore-database.md',
};

// --------------------------------------- recovery-action registry (v2)
//
// The registry classifies every recovery action the runbooks reference
// as AUTO-SAFE / OWNER-GATED / NEVER-AUTO. This service only READS it,
// to annotate incident recommendations and task assignments. It is a
// policy document, not a capability: no class of action — including
// AUTO-SAFE — is ever executed by this service.

let registry = null; // { version, updatedAt, actions: Map, detectorMapping }

function loadRegistry() {
  try {
    const raw = JSON.parse(fs.readFileSync(cfg.registryFile, 'utf8'));
    const actions = new Map();
    for (const a of raw.actions || []) actions.set(a.id, a);
    registry = {
      version: raw.version ?? null,
      updatedAt: raw.updatedAt ?? null,
      policy: raw.policy ?? null,
      classes: raw.classes || {},
      actions,
      detectorMapping: raw.detectorMapping || {},
    };
    console.log(`ops-center: recovery-action registry v${registry.version} loaded (${actions.size} actions)`);
  } catch (e) {
    registry = null;
    console.error(`ops-center: recovery-action registry unavailable (${e.message}) — incidents will carry no action classification`);
  }
}

// The registry entry a detector's recommendation maps to, or null.
function actionForDetector(detectorId) {
  if (!registry) return null;
  const m = registry.detectorMapping[detectorId];
  if (!m) return null;
  const a = registry.actions.get(m.actionId);
  if (!a) return null;
  return { id: a.id, action: a.action, class: a.class, rationale: a.rationale, runbook: a.runbook, role: m.role };
}

// ------------------------------------------------------------ state

const startedAt = Date.now();
const snap = {
  at: null,
  rpc: { ok: false, error: null, chainId: null, head: null, syncing: null, peers: null, finalized: null, latencyMs: null },
  monitor: { ok: false, error: null, status: null, txs: null },
  indexer: { configured: !!cfg.indexerUrl, ok: false, error: null, head: null, stats: null },
  explorer: { configured: !!cfg.explorerUrl, ok: false, error: null, httpStatus: null, latencyMs: null },
  disk: { path: cfg.dataDir, totalBytes: null, freeBytes: null, usedPct: null, error: null },
};
let learnedChainId = cfg.expectedChainId; // if EXPECTED_CHAIN_ID unset, first seen ID becomes the reference
let lastHead = null;
let pollsSinceHeadChange = 0;

// ------------------------------------------------------------ helpers

async function fetchWithTimeout(url, options = {}, timeoutMs = cfg.rpcTimeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

let rpcSeq = 0;
async function rpc(method, params = []) {
  const t0 = Date.now();
  const res = await fetchWithTimeout(cfg.rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcSeq, method, params }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
  return { result: j.result, latencyMs: Date.now() - t0 };
}

async function getJson(url) {
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const hex = (v) => (typeof v === 'string' && v.startsWith('0x') ? parseInt(v, 16) : v);

// ------------------------------------------------------------ collectors

async function collectRpc() {
  const c = snap.rpc;
  try {
    const cid = await rpc('eth_chainId');
    c.chainId = hex(cid.result);
    c.latencyMs = cid.latencyMs;
    if (learnedChainId === null && c.chainId !== null) learnedChainId = c.chainId;
    const head = await rpc('eth_blockNumber');
    const newHead = hex(head.result);
    if (lastHead !== null && newHead === lastHead) pollsSinceHeadChange += 1;
    else pollsSinceHeadChange = 0;
    lastHead = newHead;
    c.head = newHead;
    try {
      const s = await rpc('eth_syncing');
      c.syncing = s.result; // false, or { startingBlock, currentBlock, highestBlock }
    } catch { c.syncing = null; }
    try {
      const p = await rpc('net_peerCount');
      c.peers = hex(p.result);
    } catch { c.peers = null; }
    try {
      const f = await rpc('eth_getBlockByNumber', ['finalized', false]);
      c.finalized = f.result && f.result.number ? hex(f.result.number) : null;
    } catch { c.finalized = null; }
    c.ok = true;
    c.error = null;
  } catch (e) {
    c.ok = false;
    c.error = e.name === 'AbortError' ? `timeout after ${cfg.rpcTimeoutMs}ms` : String(e.message || e);
  }
}

async function collectMonitor() {
  const c = snap.monitor;
  try {
    c.status = await getJson(`${cfg.txMonitorUrl}/api/status`);
    const txBody = await getJson(`${cfg.txMonitorUrl}/api/txs?limit=100`);
    // The monitor returns { txs: [...] }; accept a bare array too.
    c.txs = Array.isArray(txBody) ? txBody : (txBody && Array.isArray(txBody.txs) ? txBody.txs : null);
    c.ok = true;
    c.error = null;
  } catch (e) {
    c.ok = false;
    c.error = e.name === 'AbortError' ? `timeout after ${cfg.rpcTimeoutMs}ms` : String(e.message || e);
    c.status = null;
    c.txs = null;
  }
}

async function collectIndexer() {
  const c = snap.indexer;
  if (!c.configured) return;
  try {
    const stats = await getJson(`${cfg.indexerUrl}/stats`);
    c.stats = stats;
    // Indexer head = highest block across scanned ranges. Liberal: also
    // accept a direct head field if a future indexer provides one.
    let head = null;
    if (typeof stats.head === 'number') head = stats.head;
    else if (typeof stats.last_block === 'number') head = stats.last_block;
    else if (Array.isArray(stats.ranges) && stats.ranges.length) {
      head = Math.max(...stats.ranges.map((r) => r.to_block ?? 0));
    }
    c.head = head;
    c.ok = true;
    c.error = null;
  } catch (e) {
    c.ok = false;
    c.error = e.name === 'AbortError' ? `timeout after ${cfg.rpcTimeoutMs}ms` : String(e.message || e);
    c.head = null;
    c.stats = null;
  }
}

async function collectExplorer() {
  const c = snap.explorer;
  if (!c.configured) return;
  const t0 = Date.now();
  try {
    const res = await fetchWithTimeout(cfg.explorerUrl, { method: 'GET' });
    c.httpStatus = res.status;
    c.latencyMs = Date.now() - t0;
    c.ok = res.status < 500;
    c.error = res.status >= 500 ? `HTTP ${res.status}` : null;
  } catch (e) {
    c.ok = false;
    c.httpStatus = null;
    c.latencyMs = null;
    c.error = e.name === 'AbortError' ? `timeout after ${cfg.rpcTimeoutMs}ms` : String(e.message || e);
  }
}

function collectDisk() {
  const c = snap.disk;
  try {
    const s = fs.statfsSync(cfg.dataDir);
    c.totalBytes = s.blocks * s.bsize;
    c.freeBytes = s.bavail * s.bsize;
    c.usedPct = c.totalBytes ? Math.round((1 - c.freeBytes / c.totalBytes) * 1000) / 10 : null;
    c.error = null;
  } catch (e) {
    c.error = String(e.message || e);
    c.usedPct = null;
  }
}

// ------------------------------------------------------------ detectors
//
// Each detector: evaluate() -> { level: OK|WARN|CRIT|UNKNOWN, message,
// detail }. The hysteresis wrapper below only commits a level change
// after cfg.confirmPolls consecutive polls agree, so single-poll
// blips never flap state or spam incidents.

const detectors = [
  {
    id: 'rpc_reachability',
    name: 'RPC endpoint',
    runbook: RUNBOOKS.restart,
    privileged: true,
    recommendation:
      'Check the node process and its logs; confirm the RPC port is listening and the host is healthy. ' +
      'If the node must be restarted, follow the runbook — a restart is a privileged action and is NOT executed by this service.',
    evaluate() {
      if (snap.rpc.ok) return { level: 'OK', message: `RPC answering on ${cfg.rpcUrl} (${snap.rpc.latencyMs} ms).` };
      return { level: 'CRIT', message: `RPC endpoint ${cfg.rpcUrl} is not answering: ${snap.rpc.error}. No chain data can be observed until it returns.` };
    },
  },
  {
    id: 'chain_id',
    name: 'Chain ID',
    runbook: RUNBOOKS.restart,
    privileged: true,
    recommendation:
      'The endpoint is serving a different chain than expected. Treat all data from it as untrusted, verify the node ' +
      'configuration (chain-info / genesis) against the deployment record, and correct the RPC target or node config. ' +
      'Configuration changes are privileged and are NOT executed by this service.',
    evaluate() {
      if (!snap.rpc.ok || snap.rpc.chainId === null) return { level: 'UNKNOWN', message: 'Chain ID cannot be checked while the RPC is unreachable.' };
      if (learnedChainId !== null && snap.rpc.chainId !== learnedChainId) {
        return { level: 'CRIT', message: `Chain ID mismatch: endpoint reports ${snap.rpc.chainId}, expected ${learnedChainId}. This endpoint is not the RTBNXH network this center is configured to watch.` };
      }
      return { level: 'OK', message: `Chain ID ${snap.rpc.chainId} matches ${cfg.expectedChainId !== null ? 'the configured expectation' : 'the ID learned at startup'}.` };
    },
  },
  {
    id: 'block_stall',
    name: 'Block production (stall)',
    runbook: RUNBOOKS.sequencer,
    privileged: true,
    recommendation:
      'A stalled head on a single-sequencer chain means the sequencer has stopped producing blocks; there is no failover ' +
      'at launch size and queued user transactions expire — users must resubmit after recovery. Check the sequencer process, ' +
      'logs, host disk and memory per the runbook. Restarting the sequencer is privileged and is NOT executed by this service.',
    evaluate() {
      if (!snap.rpc.ok) return { level: 'UNKNOWN', message: 'Block production cannot be observed while the RPC is unreachable.' };
      if (pollsSinceHeadChange >= cfg.stallCritPolls) {
        return { level: 'CRIT', message: `Head has not advanced for ${pollsSinceHeadChange} consecutive polls (stuck at block ${snap.rpc.head}). The sequencer appears halted.` };
      }
      if (pollsSinceHeadChange >= cfg.stallWarnPolls) {
        return { level: 'WARN', message: `Head unchanged for ${pollsSinceHeadChange} consecutive polls (block ${snap.rpc.head}). Possible sequencer stall.` };
      }
      return { level: 'OK', message: `Head advancing (block ${snap.rpc.head}).` };
    },
  },
  {
    id: 'finality_lag',
    name: 'Finality / batch posting',
    runbook: RUNBOOKS.poster,
    privileged: true,
    recommendation:
      'Finalized height falling behind the head is the batch-poster symptom on a live Orbit deployment: check the batch ' +
      'poster wallet balance and poster logs per the runbook. Refunding the poster wallet and restarting the poster are ' +
      'privileged and are NOT executed by this service. On the local devnet the finalized tag is a local-node signal only.',
    evaluate() {
      if (!snap.rpc.ok || snap.rpc.head === null) return { level: 'UNKNOWN', message: 'Finality cannot be observed while the RPC is unreachable.' };
      if (snap.rpc.finalized === null) return { level: 'UNKNOWN', message: 'The RPC does not answer the "finalized" block tag, so finality lag cannot be measured from RPC signals.' };
      const lag = Math.max(0, snap.rpc.head - snap.rpc.finalized);
      if (lag >= cfg.finalityLagCrit) return { level: 'CRIT', message: `Finalized block ${snap.rpc.finalized} trails head ${snap.rpc.head} by ${lag} blocks.` };
      if (lag >= cfg.finalityLagWarn) return { level: 'WARN', message: `Finalized block ${snap.rpc.finalized} trails head ${snap.rpc.head} by ${lag} blocks.` };
      return { level: 'OK', message: `Finalized block ${snap.rpc.finalized}, ${lag} behind head.` };
    },
  },
  {
    id: 'indexer_lag',
    name: 'Indexer synchronization',
    runbook: RUNBOOKS.resync,
    privileged: true,
    recommendation:
      'The indexer is behind the chain head (or its API is unreachable), so platform data is stale. Follow the resync ' +
      'runbook: verify the indexer process and its RPC, then resync from its last reconciled block. A resync is a ' +
      'privileged action and is NOT executed by this service.',
    evaluate() {
      if (!snap.indexer.configured) return { level: 'UNKNOWN', message: 'No indexer API configured (INDEXER_URL unset) — indexer synchronization is not monitored.' };
      if (!snap.indexer.ok) return { level: 'CRIT', message: `Indexer API ${cfg.indexerUrl} is not answering: ${snap.indexer.error}. Indexer state is unknown.` };
      if (snap.indexer.head === null || snap.rpc.head === null) return { level: 'UNKNOWN', message: 'Indexer head could not be determined from /stats.' };
      const lag = Math.max(0, snap.rpc.head - snap.indexer.head);
      if (lag >= cfg.indexerLagCrit) return { level: 'CRIT', message: `Indexer head ${snap.indexer.head} trails chain head ${snap.rpc.head} by ${lag} blocks (threshold ${cfg.indexerLagCrit}).` };
      if (lag >= cfg.indexerLagWarn) return { level: 'WARN', message: `Indexer head ${snap.indexer.head} trails chain head ${snap.rpc.head} by ${lag} blocks (threshold ${cfg.indexerLagWarn}).` };
      return { level: 'OK', message: `Indexer head ${snap.indexer.head}, ${lag} blocks behind chain head.` };
    },
  },
  {
    id: 'tx_monitor_link',
    name: 'Transaction monitor link',
    runbook: RUNBOOKS.restart,
    privileged: true,
    recommendation:
      'The transaction monitor is unreachable, so transaction-level visibility is degraded. The chain itself may be ' +
      'healthy — this detector is about observability. Restart the monitor service per the runbook if it does not ' +
      'recover; restarting services is privileged and is NOT executed by this service.',
    evaluate() {
      if (snap.monitor.ok) return { level: 'OK', message: `Transaction monitor answering at ${cfg.txMonitorUrl}.` };
      return { level: 'WARN', message: `Transaction monitor ${cfg.txMonitorUrl} is not answering: ${snap.monitor.error}. Transaction failure-rate detection is blind until it returns.` };
    },
  },
  {
    id: 'tx_failure_rate',
    name: 'Transaction failure rate',
    runbook: RUNBOOKS.restart,
    privileged: false,
    recommendation:
      'Read-only diagnosis: inspect the failing transactions in the monitor feed (revert reasons, gas, target contracts) ' +
      'and correlate with recent deployments or configuration changes. No infrastructure action is recommended until the ' +
      'failing pattern is identified; any restart or rollback that follows is privileged and requires owner authorization.',
    evaluate() {
      if (!snap.monitor.ok) return { level: 'UNKNOWN', message: 'Failure rate cannot be computed while the transaction monitor is unreachable.' };
      if (!Array.isArray(snap.monitor.txs)) return { level: 'UNKNOWN', message: 'Transaction monitor answered but returned no usable transaction list, so the failure rate cannot be computed.' };
      const settled = snap.monitor.txs.filter((t) => t.success === true || t.success === false);
      const failed = settled.filter((t) => t.success === false);
      if (settled.length < cfg.txFailMinSample) {
        return { level: 'OK', message: `Only ${settled.length} settled transactions in the monitor window (minimum sample ${cfg.txFailMinSample}) — failure rate not yet meaningful.` };
      }
      const pct = Math.round((failed.length / settled.length) * 1000) / 10;
      if (pct >= cfg.txFailCritPct) return { level: 'CRIT', message: `${failed.length} of ${settled.length} settled transactions reverted (${pct}%).` };
      if (pct >= cfg.txFailWarnPct) return { level: 'WARN', message: `${failed.length} of ${settled.length} settled transactions reverted (${pct}%).` };
      return { level: 'OK', message: `${failed.length} of ${settled.length} settled transactions reverted (${pct}%).` };
    },
  },
  {
    id: 'disk_pressure',
    name: 'Disk pressure (ops data volume)',
    runbook: RUNBOOKS.restart,
    privileged: true,
    recommendation:
      'The volume holding chain/ops data is filling up; a full disk halts sequencers and corrupts databases. Review log ' +
      'retention and volume sizing per the runbook, and take a verified backup before any cleanup near database files ' +
      '(see restore-database runbook for backup/restore discipline). Deleting data is privileged and is NOT executed by this service.',
    evaluate() {
      if (snap.disk.usedPct === null) return { level: 'UNKNOWN', message: `Disk usage could not be read: ${snap.disk.error}` };
      if (snap.disk.usedPct >= cfg.diskCritPct) return { level: 'CRIT', message: `Data volume is ${snap.disk.usedPct}% full (threshold ${cfg.diskCritPct}%).` };
      if (snap.disk.usedPct >= cfg.diskWarnPct) return { level: 'WARN', message: `Data volume is ${snap.disk.usedPct}% full (threshold ${cfg.diskWarnPct}%).` };
      return { level: 'OK', message: `Data volume ${snap.disk.usedPct}% full.` };
    },
  },
  {
    id: 'explorer_health',
    name: 'Block explorer endpoint',
    runbook: RUNBOOKS.restart,
    privileged: true,
    recommendation:
      'The explorer endpoint is failing its health check. The chain is unaffected; public visibility is. Check the ' +
      'explorer service and its database per the runbook. Restarting it is privileged and is NOT executed by this service.',
    evaluate() {
      if (!snap.explorer.configured) return { level: 'UNKNOWN', message: 'No explorer URL configured (EXPLORER_URL unset) — explorer health is not monitored.' };
      if (snap.explorer.ok) return { level: 'OK', message: `Explorer answering HTTP ${snap.explorer.httpStatus} (${snap.explorer.latencyMs} ms).` };
      return { level: 'WARN', message: `Explorer health check failing: ${snap.explorer.error || `HTTP ${snap.explorer.httpStatus}`}.` };
    },
  },
];

// detector runtime state (committed level + hysteresis counters)
const detState = new Map();
for (const d of detectors) {
  detState.set(d.id, { level: 'UNKNOWN', message: 'Not yet evaluated.', since: Date.now(), pendingLevel: null, pendingCount: 0, raw: null });
}

// ------------------------------------------------------------ incidents

const incidentsFile = path.join(cfg.dataDir, 'incidents.jsonl');
const incidents = new Map(); // id -> incident
let incidentSeq = 0;

function persistIncident(inc) {
  try {
    fs.appendFileSync(incidentsFile, JSON.stringify({ type: 'incident', incident: inc }) + '\n');
  } catch (e) {
    console.error('ops-center: failed to persist incident:', e.message);
  }
}

function loadIncidents() {
  try {
    const lines = fs.readFileSync(incidentsFile, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const rec = JSON.parse(line);
        if (rec.type === 'incident' && rec.incident && rec.incident.id) {
          incidents.set(rec.incident.id, rec.incident);
          const n = parseInt(String(rec.incident.id).split('-').pop(), 10);
          if (Number.isFinite(n) && n > incidentSeq) incidentSeq = n;
        }
      } catch { /* skip corrupt line */ }
    }
  } catch { /* no log yet — fresh start */ }
}

// ------------------------------------- task assignments (v2, Phase 5 M2)
//
// When an incident opens, a structured task-assignment record is
// created for the specialist ROLE that owns the response (from the
// registry's detector mapping). An assignment is a work order for a
// human operator: it records who should act, on what, under which
// authorization class. Creating or updating one changes nothing
// outside this service's own data directory — the assignment is never
// dispatched anywhere and executes nothing.

const assignmentsFile = path.join(cfg.dataDir, 'assignments.jsonl');
const assignments = new Map(); // id -> assignment
let assignmentSeq = 0;

function persistAssignment(asn) {
  try {
    fs.appendFileSync(assignmentsFile, JSON.stringify({ type: 'assignment', assignment: asn }) + '\n');
  } catch (e) {
    console.error('ops-center: failed to persist assignment:', e.message);
  }
}

function loadAssignments() {
  try {
    const lines = fs.readFileSync(assignmentsFile, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const rec = JSON.parse(line);
        if (rec.type === 'assignment' && rec.assignment && rec.assignment.id) {
          assignments.set(rec.assignment.id, rec.assignment);
          const n = parseInt(String(rec.assignment.id).split('-').pop(), 10);
          if (Number.isFinite(n) && n > assignmentSeq) assignmentSeq = n;
        }
      } catch { /* skip corrupt line */ }
    }
  } catch { /* no log yet — fresh start */ }
}

function createAssignment(inc, det) {
  const act = actionForDetector(det.id);
  assignmentSeq += 1;
  const now = new Date().toISOString();
  const asn = {
    id: `TASK-${now.slice(0, 10).replace(/-/g, '')}-${String(assignmentSeq).padStart(4, '0')}`,
    incidentId: inc.id,
    detectorId: det.id,
    detectorName: det.name,
    severity: inc.severity,
    status: 'assigned', // assigned -> acknowledged -> completed
    assignedRole: act ? act.role : 'unassigned',
    recommendedRunbook: inc.runbook.path,
    recoveryAction: act ? { id: act.id, action: act.action, class: act.class } : null,
    authorizationNote: act
      ? (act.class === 'NEVER-AUTO'
          ? 'NEVER-AUTO — this action must never be automated; it requires a governed owner decision.'
          : act.class === 'OWNER-GATED'
            ? 'OWNER AUTHORIZATION REQUIRED — not executed. The assigned specialist escalates to the owner before acting.'
            : 'Classified AUTO-SAFE for a human operator (reversible, no financial/consensus effect). This service still executes nothing.')
      : 'No registry classification available (registry not loaded).',
    createdAt: now,
    updatedAt: now,
    history: [{ at: now, event: 'assigned', detail: `Assigned to role ${act ? act.role : 'unassigned'} on incident ${inc.id}.` }],
  };
  assignments.set(asn.id, asn);
  persistAssignment(asn);
  console.log(`ops-center: assignment ${asn.id} created for ${inc.id} (role ${asn.assignedRole}, class ${act ? act.class : 'unclassified'})`);
  return asn;
}

function assignmentForIncident(incidentId) {
  for (const asn of assignments.values()) {
    if (asn.incidentId === incidentId) return asn;
  }
  return null;
}

function updateAssignment(incidentId, event, detail, patch = {}) {
  const asn = assignmentForIncident(incidentId);
  if (!asn) return;
  Object.assign(asn, patch);
  asn.updatedAt = new Date().toISOString();
  asn.history.push({ at: asn.updatedAt, event, detail });
  persistAssignment(asn);
}

function openIncident(det, level, message) {
  incidentSeq += 1;
  const now = new Date().toISOString();
  const id = `INC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(incidentSeq).padStart(4, '0')}`;
  const act = actionForDetector(det.id);
  const inc = {
    id,
    detectorId: det.id,
    detectorName: det.name,
    severity: level,
    state: 'open',
    title: `${det.name}: ${level}`,
    explanation: message,
    recommendation: det.recommendation,
    runbook: { file: det.runbook, path: `${RUNBOOK_DIR}/${det.runbook}` },
    privileged: det.privileged,
    authorizationBanner: det.privileged ? 'OWNER AUTHORIZATION REQUIRED — not executed' : null,
    recoveryAction: act ? { id: act.id, action: act.action, class: act.class, rationale: act.rationale, runbook: act.runbook } : null,
    openedAt: now,
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    resolution: null,
    history: [{ at: now, event: 'opened', detail: message }],
  };
  incidents.set(id, inc);
  persistIncident(inc);
  console.log(`ops-center: incident ${id} opened (${det.id}, ${level})`);
  const asn = createAssignment(inc, det);
  inc.assignmentId = asn.id;
  persistIncident(inc);
  return inc;
}

function findOpenIncident(detectorId) {
  for (const inc of incidents.values()) {
    if (inc.detectorId === detectorId && inc.state !== 'resolved') return inc;
  }
  return null;
}

function escalateIncident(inc, level, message) {
  inc.severity = level;
  inc.title = `${inc.detectorName}: ${level}`;
  inc.explanation = message;
  inc.history.push({ at: new Date().toISOString(), event: 'escalated', detail: message });
  persistIncident(inc);
  updateAssignment(inc.id, 'escalated', message, { severity: level });
  console.log(`ops-center: incident ${inc.id} escalated to ${level}`);
}

function resolveIncident(inc, how) {
  inc.state = 'resolved';
  inc.resolvedAt = new Date().toISOString();
  inc.resolution = how;
  inc.history.push({ at: inc.resolvedAt, event: 'resolved', detail: how });
  persistIncident(inc);
  updateAssignment(inc.id, 'completed', how, { status: 'completed' });
  console.log(`ops-center: incident ${inc.id} resolved (${how})`);
}

// Called after each committed detector-level change.
function onDetectorTransition(det, prev, next, message) {
  const open = findOpenIncident(det.id);
  if ((next === 'WARN' || next === 'CRIT') && prev !== 'WARN' && prev !== 'CRIT' && !open) {
    openIncident(det, next, message);
  } else if (next === 'CRIT' && open && open.severity === 'WARN') {
    escalateIncident(open, next, message);
  } else if (next === 'OK' && open) {
    resolveIncident(open, 'Detector recovered to OK.');
  }
}

// ------------------------------------------------------------ poll loop

let polling = false;
async function pollOnce() {
  if (polling) return;
  polling = true;
  try {
    await collectRpc();
    await Promise.all([collectMonitor(), collectIndexer(), collectExplorer()]);
    collectDisk();
    snap.at = new Date().toISOString();
    for (const det of detectors) {
      const st = detState.get(det.id);
      let raw;
      try {
        raw = det.evaluate();
      } catch (e) {
        raw = { level: 'UNKNOWN', message: `Detector error: ${e.message}` };
      }
      st.raw = raw;
      if (raw.level === st.level) {
        st.pendingLevel = null;
        st.pendingCount = 0;
        st.message = raw.message;
        continue;
      }
      if (st.pendingLevel === raw.level) st.pendingCount += 1;
      else { st.pendingLevel = raw.level; st.pendingCount = 1; }
      if (st.pendingCount >= cfg.confirmPolls) {
        const prev = st.level;
        st.level = raw.level;
        st.message = raw.message;
        st.since = Date.now();
        st.pendingLevel = null;
        st.pendingCount = 0;
        onDetectorTransition(det, prev, st.level, raw.message);
      }
    }
  } finally {
    polling = false;
  }
}

// ------------------------------------------------------------ panels (v2)
//
// Owner dashboard panels are curated JSON generated from the project's
// own documents by tools/build-panels.js into cfg.panelsDir. This
// service serves them verbatim, adding only servedAt and a staleness
// flag. A missing or unparsable panel file is served as UNAVAILABLE
// with the reason — never as invented data.

const PANEL_NAMES = ['security', 'deployments', 'agents', 'costs'];

function loadPanel(name) {
  const file = path.join(cfg.panelsDir, `${name}.json`);
  try {
    const panel = JSON.parse(fs.readFileSync(file, 'utf8'));
    const generatedAt = panel.generatedAt || null;
    const ageHours = generatedAt ? Math.round(((Date.now() - new Date(generatedAt).getTime()) / 3600000) * 10) / 10 : null;
    return {
      ...panel,
      servedAt: new Date().toISOString(),
      ageHours,
      stale: ageHours !== null && ageHours > cfg.panelStaleHours,
    };
  } catch (e) {
    return {
      panel: name,
      status: 'unavailable',
      generatedAt: null,
      source: [],
      reason: `Panel data file ${name}.json could not be read (${e.message}). Regenerate with tools/build-panels.js.`,
      servedAt: new Date().toISOString(),
      ageHours: null,
      stale: true,
    };
  }
}

function loadPanels() {
  const out = {};
  for (const name of PANEL_NAMES) out[name] = loadPanel(name);
  return out;
}

// ------------------------------------------------------------ report

function overallLevel() {
  let worst = 'OK';
  for (const st of detState.values()) {
    if (st.level === 'CRIT') return 'CRIT';
    if (st.level === 'WARN') worst = 'WARN';
  }
  return worst;
}

function generateReport() {
  const now = new Date();
  const since24 = now.getTime() - 24 * 60 * 60 * 1000;
  const recent = [...incidents.values()].filter((i) => new Date(i.openedAt).getTime() >= since24);
  const open = [...incidents.values()].filter((i) => i.state !== 'resolved');
  const lines = [];
  lines.push('# RTBNXH — Network Status Report');
  lines.push('');
  lines.push(`Generated: ${now.toISOString()} by the RTBNXH ops center (read-only diagnostics).`);
  lines.push(`Network: ${cfg.chainLabel} · RPC: ${cfg.rpcUrl}`);
  lines.push('');
  lines.push('## Current state');
  lines.push('');
  lines.push(`- Overall status: **${overallLevel()}**`);
  lines.push(`- Chain ID: ${snap.rpc.chainId ?? 'unknown'} (expected: ${learnedChainId ?? 'not yet learned'})`);
  lines.push(`- Head block: ${snap.rpc.head ?? 'unknown'} · finalized: ${snap.rpc.finalized ?? 'unknown'}`);
  lines.push(`- RPC: ${snap.rpc.ok ? `answering (${snap.rpc.latencyMs} ms)` : `DOWN — ${snap.rpc.error}`}`);
  lines.push(`- Transaction monitor: ${snap.monitor.ok ? 'answering' : `unreachable — ${snap.monitor.error}`}`);
  lines.push(`- Indexer: ${!snap.indexer.configured ? 'not configured' : snap.indexer.ok ? `head ${snap.indexer.head}, lag ${snap.rpc.head !== null && snap.indexer.head !== null ? Math.max(0, snap.rpc.head - snap.indexer.head) : 'unknown'} blocks` : `unreachable — ${snap.indexer.error}`}`);
  lines.push(`- Data volume: ${snap.disk.usedPct === null ? 'unknown' : `${snap.disk.usedPct}% full`}`);
  lines.push('');
  lines.push('## Detectors');
  lines.push('');
  lines.push('| Detector | State | Reading |');
  lines.push('|---|---|---|');
  for (const det of detectors) {
    const st = detState.get(det.id);
    lines.push(`| ${det.name} | ${st.level} | ${String(st.message).replace(/\|/g, '/')} |`);
  }
  lines.push('');
  lines.push(`## Incidents in the last 24h (${recent.length})`);
  lines.push('');
  if (!recent.length) lines.push('No incidents in the last 24 hours.');
  for (const inc of recent.sort((a, b) => a.openedAt.localeCompare(b.openedAt))) {
    lines.push(`- **${inc.id}** [${inc.severity}] ${inc.detectorName} — opened ${inc.openedAt}, state: ${inc.state}${inc.resolvedAt ? `, resolved ${inc.resolvedAt} (${inc.resolution})` : ''}`);
    lines.push(`  - ${inc.explanation}`);
  }
  lines.push('');
  lines.push(`## Open incidents & recommendations (${open.length})`);
  lines.push('');
  if (!open.length) lines.push('No open incidents. No recommendations outstanding.');
  for (const inc of open) {
    lines.push(`### ${inc.id} — ${inc.title}`);
    lines.push('');
    lines.push(inc.explanation);
    lines.push('');
    lines.push(`Recommendation (runbook: ${inc.runbook.path}): ${inc.recommendation}`);
    if (inc.recoveryAction) {
      lines.push('');
      lines.push(`Recovery action (registry v${registry ? registry.version : '?'}): **${inc.recoveryAction.id}** — classified **${inc.recoveryAction.class}**. ${inc.recoveryAction.rationale}`);
    }
    if (inc.privileged) lines.push('');
    if (inc.privileged) lines.push('> **OWNER AUTHORIZATION REQUIRED — not executed.** This ops center is read-only; it does not perform this action.');
    lines.push('');
  }
  const openAsn = [...assignments.values()].filter((a) => a.status !== 'completed');
  lines.push(`## Task assignments (${openAsn.length} open, ${assignments.size} total)`);
  lines.push('');
  if (!openAsn.length) lines.push('No open task assignments.');
  for (const asn of openAsn.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    lines.push(`- **${asn.id}** [${asn.severity}] incident ${asn.incidentId} (${asn.detectorName}) → role **${asn.assignedRole}** · status ${asn.status} · runbook ${asn.recommendedRunbook}${asn.recoveryAction ? ` · action ${asn.recoveryAction.id} (${asn.recoveryAction.class})` : ''}`);
    lines.push(`  - ${asn.authorizationNote}`);
  }
  lines.push('');
  lines.push('## Owner panels (summary)');
  lines.push('');
  const panels = loadPanels();
  for (const name of PANEL_NAMES) {
    const p = panels[name];
    const src = Array.isArray(p.source) && p.source.length ? `source: ${p.source.join(', ')}` : 'no source';
    const when = p.generatedAt ? `generated ${p.generatedAt}${p.stale ? ' — STALE' : ''}` : 'no generation date';
    if (name === 'security' && p.status === 'ok') {
      lines.push(`- **Security findings:** ${p.openCount} open / ${p.closedCount} closed of ${p.findings.length} (${src}; ${when}). ${p.releaseGate || ''}`);
      if (p.fuzz && p.fuzz.verdict) lines.push(`  - Contract fuzz: ${p.fuzz.verdict}`);
    } else if (name === 'deployments' && p.status === 'ok') {
      lines.push(`- **Deployment history:** local simulation deployed (chain 31337, ${p.local ? p.local.contracts.length : 0} contracts recorded); public testnet: ${p.testnet ? p.testnet.status : 'unknown'} (${src}; ${when}).`);
    } else if (name === 'agents' && p.status === 'ok') {
      const counts = {};
      for (const w of p.workstreams) counts[w.status] = (counts[w.status] || 0) + 1;
      lines.push(`- **Agent task status:** ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(' · ')} (${src}; ${when}).`);
    } else if (name === 'costs') {
      lines.push(`- **Infrastructure costs:** ${p.message || 'unavailable — no billing source connected'} (${when}).`);
    } else {
      lines.push(`- **${name}:** unavailable — ${p.reason || 'no data'} (${src}; ${when}).`);
    }
  }
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push('- All signals are RPC-observable only. No sequencer-internal metrics (queue depth, batch poster wallet, validator state) are visible to this service; detectors infer from head/finality progression.');
  lines.push('- This report was generated from live polls, not from stored history, except incident records which persist in the ops-center incident log.');
  return lines.join('\n') + '\n';
}

function writeDailyReport() {
  const dir = path.join(cfg.dataDir, 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `report-${new Date().toISOString().slice(0, 10)}.md`);
  fs.writeFileSync(file, generateReport());
  return file;
}

// ------------------------------------------------------------ HTTP API

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function statusPayload() {
  return {
    service: 'rtbnxh-ops-center',
    chainLabel: cfg.chainLabel,
    at: snap.at,
    startedAt: new Date(startedAt).toISOString(),
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    overall: overallLevel(),
    chain: {
      rpcUrl: cfg.rpcUrl,
      chainId: snap.rpc.chainId,
      expectedChainId: learnedChainId,
      head: snap.rpc.head,
      finalized: snap.rpc.finalized,
      syncing: snap.rpc.syncing,
      peers: snap.rpc.peers,
      rpcOk: snap.rpc.ok,
      rpcError: snap.rpc.error,
      rpcLatencyMs: snap.rpc.latencyMs,
      pollsSinceHeadChange,
    },
    monitor: { url: cfg.txMonitorUrl, ok: snap.monitor.ok, error: snap.monitor.error, status: snap.monitor.status },
    indexer: { configured: snap.indexer.configured, url: cfg.indexerUrl || null, ok: snap.indexer.ok, error: snap.indexer.error, head: snap.indexer.head, lag: snap.rpc.head !== null && snap.indexer.head !== null ? Math.max(0, snap.rpc.head - snap.indexer.head) : null },
    explorer: { configured: snap.explorer.configured, ok: snap.explorer.ok, httpStatus: snap.explorer.httpStatus, error: snap.explorer.error },
    disk: snap.disk,
    detectors: detectors.map((d) => {
      const st = detState.get(d.id);
      return { id: d.id, name: d.name, level: st.level, message: st.message, since: new Date(st.since).toISOString(), runbook: `${RUNBOOK_DIR}/${d.runbook}`, privileged: d.privileged };
    }),
    openIncidents: [...incidents.values()].filter((i) => i.state !== 'resolved').length,
    totalIncidents: incidents.size,
    assignments: {
      open: [...assignments.values()].filter((a) => a.status !== 'completed').length,
      total: assignments.size,
    },
    registry: registry ? { version: registry.version, updatedAt: registry.updatedAt, actions: registry.actions.size } : null,
    panels: Object.fromEntries(PANEL_NAMES.map((n) => { const p = loadPanel(n); return [n, { status: p.status, generatedAt: p.generatedAt ?? null, stale: !!p.stale }]; })),
    readOnly: true,
    note: 'Read-only diagnostics. This service never executes infrastructure actions; privileged steps appear only as recommendations requiring owner authorization.',
  };
}

const indexHtmlPath = path.join(__dirname, 'index.html');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(indexHtmlPath, 'utf8'));
  }

  if (url.pathname === '/api/status' && req.method === 'GET') return sendJson(res, 200, statusPayload());

  if (url.pathname === '/api/detectors' && req.method === 'GET') {
    return sendJson(res, 200, statusPayload().detectors);
  }

  if (url.pathname === '/api/incidents' && req.method === 'GET') {
    const stateFilter = url.searchParams.get('state');
    let list = [...incidents.values()].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    if (stateFilter) list = list.filter((i) => (stateFilter === 'open' ? i.state !== 'resolved' : i.state === stateFilter));
    return sendJson(res, 200, list);
  }

  if (url.pathname === '/api/assignments' && req.method === 'GET') {
    const stateFilter = url.searchParams.get('state');
    let list = [...assignments.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (stateFilter) list = list.filter((a) => (stateFilter === 'open' ? a.status !== 'completed' : a.status === stateFilter));
    return sendJson(res, 200, list);
  }

  if (url.pathname === '/api/registry' && req.method === 'GET') {
    if (!registry) return sendJson(res, 503, { error: 'recovery-action registry not loaded', file: cfg.registryFile });
    return sendJson(res, 200, {
      registry: 'rtbnxh-recovery-actions',
      version: registry.version,
      updatedAt: registry.updatedAt,
      policy: registry.policy,
      classes: registry.classes,
      actions: [...registry.actions.values()],
      detectorMapping: registry.detectorMapping,
      note: 'Classification only. This service executes no action of any class.',
    });
  }

  if (url.pathname === '/api/panels' && req.method === 'GET') {
    return sendJson(res, 200, loadPanels());
  }

  const panelMatch = url.pathname.match(/^\/api\/panels\/([a-z]+)$/);
  if (panelMatch && req.method === 'GET') {
    if (!PANEL_NAMES.includes(panelMatch[1])) return sendJson(res, 404, { error: 'unknown panel', panels: PANEL_NAMES });
    return sendJson(res, 200, loadPanel(panelMatch[1]));
  }

  const incMatch = url.pathname.match(/^\/api\/incidents\/([^/]+)\/(ack|resolve)$/);
  if (incMatch && req.method === 'POST') {
    const inc = incidents.get(decodeURIComponent(incMatch[1]));
    if (!inc) return sendJson(res, 404, { error: 'incident not found' });
    if (inc.state === 'resolved') return sendJson(res, 409, { error: 'incident already resolved', incident: inc });
    const body = await readBody(req);
    const now = new Date().toISOString();
    if (incMatch[2] === 'ack') {
      inc.state = 'acknowledged';
      inc.acknowledgedAt = now;
      inc.acknowledgedBy = typeof body.by === 'string' ? body.by.slice(0, 64) : 'operator';
      inc.history.push({ at: now, event: 'acknowledged', detail: `Acknowledged by ${inc.acknowledgedBy}. Acknowledgement records human awareness only — no infrastructure action was taken.` });
      persistIncident(inc);
      updateAssignment(inc.id, 'acknowledged', `Acknowledged by ${inc.acknowledgedBy}.`, { status: 'acknowledged' });
    } else {
      inc.state = 'resolved';
      inc.resolvedAt = now;
      inc.resolution = typeof body.note === 'string' && body.note ? body.note.slice(0, 500) : 'Manually resolved by operator.';
      inc.history.push({ at: now, event: 'resolved', detail: inc.resolution });
      persistIncident(inc);
      updateAssignment(inc.id, 'completed', inc.resolution, { status: 'completed' });
    }
    return sendJson(res, 200, inc);
  }

  if (url.pathname === '/api/report' && req.method === 'GET') {
    const md = generateReport();
    if (url.searchParams.get('format') === 'json') return sendJson(res, 200, { markdown: md });
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'access-control-allow-origin': '*' });
    return res.end(md);
  }

  if (url.pathname === '/api/report/write' && req.method === 'POST') {
    try {
      const file = writeDailyReport();
      return sendJson(res, 200, { written: file });
    } catch (e) {
      return sendJson(res, 500, { error: String(e.message || e) });
    }
  }

  return sendJson(res, 404, { error: 'not found', routes: ['/', '/api/status', '/api/detectors', '/api/incidents', '/api/incidents/:id/ack', '/api/incidents/:id/resolve', '/api/assignments', '/api/registry', '/api/panels', '/api/panels/:name', '/api/report', '/api/report/write'] });
});

// ------------------------------------------------------------ startup

fs.mkdirSync(cfg.dataDir, { recursive: true });
loadRegistry();
loadIncidents();
loadAssignments();

server.listen(cfg.port, '127.0.0.1', () => {
  console.log(`RTBNXH ops center (read-only) listening on http://127.0.0.1:${cfg.port}`);
  console.log(`  RPC: ${cfg.rpcUrl} · monitor: ${cfg.txMonitorUrl} · indexer: ${cfg.indexerUrl || '(not configured)'} · explorer: ${cfg.explorerUrl || '(not configured)'}`);
  console.log(`  data dir: ${cfg.dataDir} · poll: ${cfg.pollMs}ms · incidents loaded: ${incidents.size} · assignments loaded: ${assignments.size}`);
});

pollOnce();
setInterval(pollOnce, cfg.pollMs);
try { writeDailyReport(); } catch (e) { console.error('ops-center: initial report write failed:', e.message); }
setInterval(() => { try { writeDailyReport(); } catch { /* logged at startup path */ } }, cfg.reportIntervalMs);
