#!/usr/bin/env node
// RTBNXH ops center v2 — live verification driver (Phase 5 M2/M12).
//
// Pure-HTTP driver: it starts NO processes. Orchestration (anvil,
// tx-monitor, ops-center) is done by the operator/shell; this driver
// exercises the running stack end to end:
//
//   healthy -> stall (via the node's own mining-control RPC) ->
//   incident opens (WARN) + task assignment created -> escalates
//   (CRIT) -> acknowledge via API -> mining resumes -> incident
//   auto-resolves + assignment completes -> registry / panels /
//   report / UI assertions.
//
// Env: OPS_URL (default http://127.0.0.1:8790), RPC_URL (the scratch
// node, default http://127.0.0.1:8545).
// Exit 0 = every assertion passed.

'use strict';

const OPS = process.env.OPS_URL || 'http://127.0.0.1:8790';
const RPC = process.env.RPC_URL || 'http://127.0.0.1:8545';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return ok;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}
async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}
let rpcSeq = 0;
async function rpc(method, params = []) {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcSeq, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
const head = async () => parseInt(await rpc('eth_blockNumber'), 16);

async function waitFor(name, fn, timeoutMs = 45000, stepMs = 500) {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* keep waiting */ }
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${name}`);
    await sleep(stepMs);
  }
}

(async () => {
  const tStart = new Date().toISOString();
  console.log(`ops-center v2 verification — started ${tStart}`);
  console.log(`OPS_URL=${OPS} RPC_URL=${RPC}`);

  // ---- 1. healthy state
  const healthy = await waitFor('healthy status', async () => {
    const st = await getJson(`${OPS}/api/status`);
    return st.overall === 'OK' && st.chain.head > 0 ? st : null;
  });
  const h1 = healthy.chain.head;
  await sleep(2200);
  const st2 = await getJson(`${OPS}/api/status`);
  check('healthy: overall OK and head advancing', st2.overall === 'OK' && st2.chain.head > h1, `head ${h1} -> ${st2.chain.head}`);
  check('status payload carries registry + assignments + panels', !!healthy.registry && !!healthy.assignments && !!healthy.panels,
    `registry v${healthy.registry?.version}, assignments total ${healthy.assignments?.total}`);

  // ---- 2. stall the node (mining control on the scratch node only)
  await rpc('evm_setIntervalMining', [0]);
  await sleep(2600);
  const f1 = await head();
  await sleep(2000);
  const f2 = await head();
  check('stall induced: head frozen', f1 === f2, `head stuck at ${f2}`);

  // ---- 3. incident + assignment
  const inc = await waitFor('block_stall incident', async () => {
    const list = await getJson(`${OPS}/api/incidents?state=open`);
    return list.find((i) => i.detectorId === 'block_stall') || null;
  });
  check('stall incident opened', true, `${inc.id} severity ${inc.severity} at ${inc.openedAt}`);
  check('incident carries registry classification', inc.recoveryAction && inc.recoveryAction.id === 'restart-sequencer-node' && inc.recoveryAction.class === 'OWNER-GATED',
    JSON.stringify(inc.recoveryAction && { id: inc.recoveryAction.id, class: inc.recoveryAction.class }));
  const asnList = await getJson(`${OPS}/api/assignments`);
  const asn = asnList.find((a) => a.incidentId === inc.id);
  check('task assignment created for the incident', !!asn, asn ? asn.id : 'none');
  if (asn) {
    check('assignment: role / action / class / status',
      asn.assignedRole === 'node-ops' && asn.recoveryAction?.id === 'restart-sequencer-node' && asn.recoveryAction?.class === 'OWNER-GATED' && asn.status === 'assigned',
      `role ${asn.assignedRole}, action ${asn.recoveryAction?.id}, class ${asn.recoveryAction?.class}, status ${asn.status}`);
    check('assignment cross-linked from incident', inc.assignmentId === asn.id, `incident.assignmentId=${inc.assignmentId}`);
  }

  // ---- 4. escalation
  const esc = await waitFor('escalation to CRIT', async () => {
    const list = await getJson(`${OPS}/api/incidents`);
    const i = list.find((x) => x.id === inc.id);
    return i && i.severity === 'CRIT' ? i : null;
  });
  check('incident escalated WARN -> CRIT', true, `at ${esc.history.filter((h) => h.event === 'escalated').map((h) => h.at).join(',') || 'n/a'}`);
  const asnEsc = (await getJson(`${OPS}/api/assignments`)).find((a) => a.incidentId === inc.id);
  check('assignment severity tracked the escalation', asnEsc && asnEsc.severity === 'CRIT', `assignment severity ${asnEsc?.severity}`);

  // ---- 5. acknowledge
  const acked = await postJson(`${OPS}/api/incidents/${encodeURIComponent(inc.id)}/ack`, { by: 'verify-v2' });
  check('acknowledge via API', acked.state === 'acknowledged', `state ${acked.state}`);
  const asnAck = (await getJson(`${OPS}/api/assignments`)).find((a) => a.incidentId === inc.id);
  check('assignment status -> acknowledged', asnAck && asnAck.status === 'acknowledged', `status ${asnAck?.status}`);

  // ---- 6. resume -> auto-resolve -> assignment completes
  await rpc('evm_setIntervalMining', [1]);
  const resolved = await waitFor('auto-resolve', async () => {
    const list = await getJson(`${OPS}/api/incidents`);
    const i = list.find((x) => x.id === inc.id);
    return i && i.state === 'resolved' ? i : null;
  }, 60000);
  check('incident auto-resolved on recovery', true, `resolved ${resolved.resolvedAt} (${resolved.resolution})`);
  const asnDone = (await getJson(`${OPS}/api/assignments`)).find((a) => a.incidentId === inc.id);
  check('assignment status -> completed', asnDone && asnDone.status === 'completed', `status ${asnDone?.status}`);

  // ---- 7. registry endpoint
  const reg = await getJson(`${OPS}/api/registry`);
  const classes = {};
  for (const a of reg.actions) classes[a.class] = (classes[a.class] || 0) + 1;
  check('registry endpoint: 22 actions, three classes',
    reg.actions.length === 22 && classes['AUTO-SAFE'] === 7 && classes['OWNER-GATED'] === 10 && classes['NEVER-AUTO'] === 5,
    JSON.stringify(classes));

  // ---- 8. panels
  const panels = await getJson(`${OPS}/api/panels`);
  check('panels: four panels served', ['security', 'deployments', 'agents', 'costs'].every((n) => panels[n]), Object.keys(panels).join(','));
  check('panels: costs is UNAVAILABLE with the exact honesty message',
    panels.costs.status === 'unavailable' && panels.costs.message === 'unavailable — no billing source connected',
    panels.costs.message || panels.costs.status);
  check('panels: security counts match the source register (11 open / 4 closed)',
    panels.security.status === 'ok' && panels.security.openCount === 11 && panels.security.closedCount === 4,
    `open ${panels.security.openCount}, closed ${panels.security.closedCount}`);
  check('panels: deployments shows the testnet funding gate',
    panels.deployments.status === 'ok' && panels.deployments.testnet.status === 'not deployed — funding gate',
    panels.deployments.testnet?.status);
  check('panels: every panel cites a source or says why not',
    Object.values(panels).every((p) => (Array.isArray(p.source) && p.source.length) || p.reason || p.message),
    '');

  // ---- 9. report + UI
  const report = await (await fetch(`${OPS}/api/report`)).text();
  check('daily report includes task assignments + owner panels sections',
    report.includes('## Task assignments') && report.includes('## Owner panels (summary)') && report.includes('Infrastructure costs:** unavailable — no billing source connected'),
    '');
  const ui = await (await fetch(`${OPS}/`)).text();
  check('UI serves owner dashboard + assignments sections', ui.includes('Owner dashboard') && ui.includes('Task assignments'), '');

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} assertions passed.`);
  if (failed.length) { console.error('VERIFICATION FAILED'); process.exit(1); }
  console.log('VERIFICATION PASSED');
})().catch((e) => { console.error('VERIFICATION ERROR:', e.message); process.exit(2); });
