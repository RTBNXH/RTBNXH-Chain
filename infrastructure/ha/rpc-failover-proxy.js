#!/usr/bin/env node
/*
 * RTBNXH — RPC failover proxy (v1, HTTP JSON-RPC only)
 * =====================================================================
 * Zero-dependency Node reverse proxy that sits in front of two or more
 * EVM JSON-RPC upstreams (priority order: first = primary) and routes
 * every request to the highest-priority upstream that is currently
 * healthy.
 *
 * Health model
 *   - Every HEALTH_INTERVAL_MS, each upstream is probed with
 *     `eth_blockNumber` (cheap, read-only, no state change).
 *   - An upstream is marked DOWN after a failed/timed-out probe and UP
 *     after a successful one.
 *   - FAILBACK: when a higher-priority upstream recovers, the proxy only
 *     switches back after FAILBACK_CHECKS *consecutive* successful
 *     probes. This prevents flapping a recovering node that answers one
 *     ping and dies again. Until then the proxy "sticks" to the current
 *     (lower-priority) upstream.
 *   - If NO upstream is healthy, requests get HTTP 503 with a JSON-RPC
 *     error body — never a silent hang.
 *
 * Passthrough
 *   The proxy is method-agnostic: it forwards the raw request body
 *   verbatim (single calls and batches), including state-changing
 *   methods such as eth_sendRawTransaction, and returns the upstream
 *   status/body verbatim. It does not parse, rewrite, or cache calls.
 *
 * WebSocket is OUT OF SCOPE for v1 — deliberately:
 *   WS subscriptions (eth_subscribe) are long-lived, stateful
 *   connections pinned to one node; transparently migrating a live
 *   subscription to another node is not possible (subscription IDs and
 *   the sequencer-feed position live on the node that created them).
 *   Production WS failover belongs in the HAProxy overlay (see
 *   docker-compose.ha.yml), which does connection-level failover for
 *   NEW connections, plus clients re-subscribing on reconnect. This
 *   proxy covers the HTTP RPC surface only and says so on /__health.
 *
 * Observability
 *   GET /__health -> { active, upstreams: [{url, healthy, consecutiveOk,
 *   lastChange}], ws: "not-proxied (see header)" }
 *   Every upstream transition is logged to stdout with a timestamp.
 *
 * Config (env):
 *   RPC_UPSTREAMS        comma-separated URLs, priority order (required)
 *   RPC_PROXY_PORT       listen port            (default 8550)
 *   HEALTH_INTERVAL_MS   probe interval         (default 1000)
 *   HEALTH_TIMEOUT_MS    probe timeout          (default 800)
 *   FAILBACK_CHECKS      consecutive OK probes before failback (default 3)
 *
 * No dependencies. Node >= 18 (global fetch).
 * =====================================================================
 */
'use strict';

const http = require('http');

const UPSTREAMS = (process.env.RPC_UPSTREAMS || '')
  .split(',').map(s => s.trim()).filter(Boolean);
const PORT = parseInt(process.env.RPC_PROXY_PORT || '8550', 10);
const HEALTH_INTERVAL_MS = parseInt(process.env.HEALTH_INTERVAL_MS || '1000', 10);
const HEALTH_TIMEOUT_MS = parseInt(process.env.HEALTH_TIMEOUT_MS || '800', 10);
const FAILBACK_CHECKS = parseInt(process.env.FAILBACK_CHECKS || '3', 10);

if (UPSTREAMS.length === 0) {
  console.error('rpc-failover-proxy: RPC_UPSTREAMS is empty — nothing to proxy. Exiting.');
  process.exit(1);
}

const state = UPSTREAMS.map((url, i) => ({
  url,
  priority: i,
  healthy: false,        // unknown until first probe completes
  probed: false,
  consecutiveOk: 0,
  lastChange: null,
  lastError: null,
}));
let activeIdx = -1;      // index into state of the upstream currently serving

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

async function probe(u) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(u.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (typeof j.result !== 'string') throw new Error('no blockNumber result');
    return true;
  } catch (e) {
    u.lastError = e.name === 'AbortError' ? `timeout >${HEALTH_TIMEOUT_MS}ms` : String(e.message || e);
    return false;
  } finally {
    clearTimeout(t);
  }
}

function pickActive() {
  // Highest-priority healthy upstream wins, BUT a higher-priority
  // upstream that just recovered must first prove FAILBACK_CHECKS
  // consecutive healthy probes (anti-flap). Lower-priority upstreams
  // become active immediately when everything above them is down
  // (failover must be fast; failback must be careful).
  for (let i = 0; i < state.length; i++) {
    const u = state[i];
    if (!u.healthy) continue;
    if (i < activeIdx && u.consecutiveOk < FAILBACK_CHECKS) continue; // recovering, not yet trusted
    return i;
  }
  return -1;
}

async function healthLoop() {
  for (const u of state) {
    const ok = await probe(u);
    const was = u.healthy;
    u.probed = true;
    if (ok) {
      u.consecutiveOk += 1;
      u.healthy = true;
      u.lastError = null;
    } else {
      u.consecutiveOk = 0;
      u.healthy = false;
    }
    if (was !== u.healthy) {
      u.lastChange = new Date().toISOString();
      log(`upstream ${u.url} -> ${u.healthy ? 'UP' : 'DOWN'}${u.lastError ? ` (${u.lastError})` : ''}`);
    }
  }
  const next = pickActive();
  if (next !== activeIdx) {
    log(`active upstream: ${activeIdx >= 0 ? state[activeIdx].url : '(none)'} -> ${next >= 0 ? state[next].url : '(none)'}`);
    activeIdx = next;
  }
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/__health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      proxy: 'rtbnxh-rpc-failover-proxy/1.0',
      active: activeIdx >= 0 ? state[activeIdx].url : null,
      upstreams: state.map(u => ({
        url: u.url, priority: u.priority, healthy: u.healthy,
        consecutiveOk: u.consecutiveOk, lastChange: u.lastChange, lastError: u.lastError,
      })),
      ws: 'not-proxied: WS subscriptions are stateful per-node; use the HAProxy overlay for connection-level WS failover',
    }, null, 2));
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'POST JSON-RPC only (GET /__health for proxy status)' } }));
    return;
  }
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    const body = Buffer.concat(chunks);
    if (activeIdx < 0) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'no healthy RPC upstream' } }));
      return;
    }
    // Try the active upstream; on a transport failure mid-request, fall
    // through to the next healthy upstream once before giving up.
    const order = [];
    for (let k = 0; k < state.length; k++) {
      const idx = (activeIdx + k) % state.length;
      if (state[idx].healthy) order.push(idx);
    }
    let lastErr = null;
    for (const idx of order) {
      try {
        const up = await fetch(state[idx].url, {
          method: 'POST',
          headers: { 'content-type': req.headers['content-type'] || 'application/json' },
          body,
        });
        const buf = Buffer.from(await up.arrayBuffer());
        res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/json' });
        res.end(buf);
        return;
      } catch (e) {
        lastErr = e;
        log(`request passthrough to ${state[idx].url} failed (${e.message || e}); trying next healthy upstream`);
        state[idx].healthy = false;
        state[idx].consecutiveOk = 0;
        state[idx].lastChange = new Date().toISOString();
        if (idx === activeIdx) activeIdx = pickActive();
      }
    }
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: `all upstreams failed: ${lastErr ? (lastErr.message || lastErr) : 'unknown'}` } }));
  });
});

(async () => {
  await healthLoop(); // establish initial state before accepting traffic
  server.listen(PORT, () => {
    log(`rpc-failover-proxy listening on :${PORT}; upstreams (priority order): ${UPSTREAMS.join(', ')}`);
    log(`health interval ${HEALTH_INTERVAL_MS}ms, timeout ${HEALTH_TIMEOUT_MS}ms, failback after ${FAILBACK_CHECKS} consecutive OK probes`);
  });
  setInterval(healthLoop, HEALTH_INTERVAL_MS);
})();
