'use strict';
/*
 * RTBNXH — Transaction Monitoring Service (Section E)
 *
 * HONESTY MODEL — read this before trusting the UI:
 * An Arbitrum Orbit / Nitro chain is sequenced by a single sequencer.
 * There is NO public Ethereum-style mempool: transactions submitted
 * directly to the sequencer are not observable by third parties before
 * they land in a block. This service therefore NEVER claims to show a
 * "pending pool". It tracks exactly three honest things:
 *
 *   SUBMITTED  — only transactions relayed through THIS service's
 *                POST /api/relay endpoint, between relay and inclusion.
 *   SEQUENCED  — the transaction has appeared in a block produced by
 *                the chain (observed by polling the RPC block stream).
 *   CONFIRMED  — the transaction's block is at least CONFIRM_DEPTH
 *                blocks deep (env-configurable, default 12).
 *   FINALIZED  — an ESTIMATE only. True L2 finality on an Orbit chain
 *                depends on the batch being posted to (and finalized
 *                on) the parent chain, which a plain L2 RPC cannot
 *                prove. If the RPC answers the 'finalized' block tag
 *                we use it and say so; otherwise we estimate the
 *                finalized head as head - FINALITY_LAG_BLOCKS and the
 *                API/UI label the status "finalized (estimate)".
 *
 * No heavy dependencies: plain Node http + hand-rolled JSON-RPC.
 *
 * Config (environment):
 *   RPC_URL             default http://127.0.0.1:8545
 *   CHAIN_LABEL         default "RTBNXH local devnet"
 *   HOST                default 127.0.0.1 (bind address; set to 0.0.0.0
 *                       only behind access control — POST /api/relay is
 *                       unauthenticated, see F-04 in
 *                       docs/security-scans-phase4.md)
 *   PORT                default 8787
 *   CONFIRM_DEPTH       default 12
 *   FINALITY_LAG_BLOCKS default 25 (estimate mode only)
 *   POLL_MS             default 1000
 *   MAX_TXS             default 200 (rolling window)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const RPC_URL = process.env.RPC_URL || 'http://127.0.0.1:8545';
const CHAIN_LABEL = process.env.CHAIN_LABEL || 'RTBNXH local devnet';
const PORT = parseInt(process.env.PORT || '8787', 10);
const HOST = process.env.HOST || '127.0.0.1';
const CONFIRM_DEPTH = parseInt(process.env.CONFIRM_DEPTH || '12', 10);
const FINALITY_LAG_BLOCKS = parseInt(process.env.FINALITY_LAG_BLOCKS || '25', 10);
const POLL_MS = parseInt(process.env.POLL_MS || '1000', 10);
const MAX_TXS = parseInt(process.env.MAX_TXS || '200', 10);

// ---------------------------------------------------------------------------
// Minimal JSON-RPC client over http/https
// ---------------------------------------------------------------------------
const rpcUrl = new URL(RPC_URL);
const rpcLib = rpcUrl.protocol === 'https:' ? require('https') : http;
let rpcId = 0;

function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params });
    const req = rpcLib.request(
      {
        hostname: rpcUrl.hostname,
        port: rpcUrl.port || (rpcUrl.protocol === 'https:' ? 443 : 80),
        path: rpcUrl.pathname + rpcUrl.search,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        timeout: 10000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(data);
            if (j.error) reject(new Error(j.error.message || JSON.stringify(j.error)));
            else resolve(j.result);
          } catch (e) {
            reject(new Error('bad RPC response: ' + data.slice(0, 200)));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('RPC timeout')));
    req.write(body);
    req.end();
  });
}

const hexToInt = (h) => (h == null ? null : parseInt(h, 16));
const weiToEth = (weiStr) => {
  try {
    const w = BigInt(weiStr);
    const whole = w / 10n ** 18n;
    const frac = (w % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : `${whole}`;
  } catch {
    return '0';
  }
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  chainId: null,
  rpcHead: 0, // latest block number reported by the RPC
  processedHead: -1, // latest block fully ingested by the monitor
  finalizedBlock: null, // number or null
  finalizedSource: 'estimate', // 'rpc' | 'estimate'
  startedAt: Date.now(),
  lastError: null,
  txs: new Map(), // hash -> record (sequenced + relayed)
  relayed: new Map(), // hash -> { submittedAt, rawTx } for relayed-not-yet-sequenced
  order: [], // hashes, newest first
};

function lifecycleStatus(rec) {
  if (rec.blockNumber == null) return 'submitted';
  if (state.finalizedBlock != null && rec.blockNumber <= state.finalizedBlock) return 'finalized';
  const conf = state.processedHead - rec.blockNumber + 1;
  if (conf >= CONFIRM_DEPTH) return 'confirmed';
  return 'sequenced';
}

function publicTx(rec) {
  const conf = rec.blockNumber == null ? 0 : Math.max(0, state.processedHead - rec.blockNumber + 1);
  return {
    hash: rec.hash,
    from: rec.from,
    to: rec.to,
    valueWei: rec.valueWei,
    valueEth: weiToEth(rec.valueWei || '0'),
    gasPriceWei: rec.gasPriceWei,
    effectiveGasPriceWei: rec.effectiveGasPriceWei,
    feeWei: rec.feeWei,
    feeEth: rec.feeWei != null ? weiToEth(rec.feeWei) : null,
    blockNumber: rec.blockNumber,
    blockTimestamp: rec.blockTimestamp,
    status: lifecycleStatus(rec),
    finalizedIsEstimate: lifecycleStatus(rec) === 'finalized' && state.finalizedSource === 'estimate',
    confirmations: conf,
    success: rec.success, // null until receipt seen
    relayed: !!rec.relayed,
    submittedAt: rec.submittedAt || null,
  };
}

function remember(rec) {
  const existing = state.txs.get(rec.hash);
  if (existing) Object.assign(existing, rec);
  else {
    state.txs.set(rec.hash, rec);
    state.order.unshift(rec.hash);
  }
  while (state.order.length > MAX_TXS) {
    const drop = state.order.pop();
    if (!state.relayed.has(drop)) state.txs.delete(drop);
  }
}

// ---------------------------------------------------------------------------
// Block ingestion
// ---------------------------------------------------------------------------
async function ingestBlock(n) {
  const block = await rpc('eth_getBlockByNumber', ['0x' + n.toString(16), true]);
  if (!block) return;
  const ts = hexToInt(block.timestamp);
  for (const tx of block.transactions || []) {
    const rec = {
      hash: tx.hash,
      from: tx.from,
      to: tx.to,
      valueWei: BigInt(tx.value || '0x0').toString(),
      gasPriceWei: tx.gasPrice ? BigInt(tx.gasPrice).toString() : null,
      effectiveGasPriceWei: null,
      feeWei: null,
      blockNumber: n,
      blockTimestamp: ts,
      success: null,
      relayed: state.relayed.has(tx.hash),
      submittedAt: state.relayed.has(tx.hash) ? state.relayed.get(tx.hash).submittedAt : null,
    };
    try {
      const r = await rpc('eth_getTransactionReceipt', [tx.hash]);
      if (r) {
        rec.success = hexToInt(r.status) === 1;
        rec.effectiveGasPriceWei = r.effectiveGasPrice ? BigInt(r.effectiveGasPrice).toString() : rec.gasPriceWei;
        if (r.gasUsed && rec.effectiveGasPriceWei) {
          rec.feeWei = (BigInt(r.gasUsed) * BigInt(rec.effectiveGasPriceWei)).toString();
        }
      }
    } catch {
      /* receipt may lag; status stays null, fee unknown — never invented */
    }
    remember(rec);
    state.relayed.delete(tx.hash);
  }
  state.processedHead = n;
}

async function refreshFinalized() {
  try {
    const b = await rpc('eth_getBlockByNumber', ['finalized', false]);
    if (b && b.number) {
      state.finalizedBlock = hexToInt(b.number);
      state.finalizedSource = 'rpc';
      return;
    }
  } catch {
    /* RPC does not support the finalized tag — fall through to estimate */
  }
  state.finalizedSource = 'estimate';
  state.finalizedBlock = Math.max(0, state.processedHead - FINALITY_LAG_BLOCKS);
}

let polling = false;
async function pollOnce() {
  if (polling) return;
  polling = true;
  try {
    if (state.chainId == null) {
      state.chainId = hexToInt(await rpc('eth_chainId', []));
    }
    state.rpcHead = hexToInt(await rpc('eth_blockNumber', []));
    if (state.processedHead < 0) {
      // First run: start at the current head (we do not backfill history;
      // the window fills from now on — stated in the README).
      state.processedHead = state.rpcHead - 1;
    }
    // Cap catch-up per tick so a long gap cannot stall the loop.
    let budget = 50;
    while (state.processedHead < state.rpcHead && budget-- > 0) {
      await ingestBlock(state.processedHead + 1);
    }
    await refreshFinalized();
    state.lastError = null;
  } catch (e) {
    state.lastError = String(e.message || e);
  } finally {
    polling = false;
  }
}

// ---------------------------------------------------------------------------
// HTTP API + UI
// ---------------------------------------------------------------------------
const indexHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(indexHtml);
  }

  if (url.pathname === '/api/status' && req.method === 'GET') {
    return sendJson(res, 200, {
      chainLabel: CHAIN_LABEL,
      rpcUrl: RPC_URL,
      chainId: state.chainId,
      headBlock: state.processedHead < 0 ? null : state.processedHead,
      rpcHeadBlock: state.rpcHead,
      lagBlocks: Math.max(0, state.rpcHead - Math.max(0, state.processedHead)),
      finalizedBlock: state.finalizedBlock,
      finalizedSource: state.finalizedSource, // 'rpc' = tag answered; 'estimate' = head - FINALITY_LAG_BLOCKS
      confirmDepth: CONFIRM_DEPTH,
      finalityLagBlocks: FINALITY_LAG_BLOCKS,
      trackedTxs: state.txs.size,
      pendingRelayed: state.relayed.size,
      uptimeSec: Math.floor((Date.now() - state.startedAt) / 1000),
      lastError: state.lastError,
    });
  }

  if (url.pathname === '/api/txs' && req.method === 'GET') {
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50', 10), MAX_TXS);
    const pending = [...state.relayed.entries()].map(([hash, r]) => ({
      hash,
      from: r.from || null,
      to: r.to || null,
      valueWei: null,
      valueEth: null,
      gasPriceWei: null,
      effectiveGasPriceWei: null,
      feeWei: null,
      feeEth: null,
      blockNumber: null,
      blockTimestamp: null,
      status: 'submitted',
      finalizedIsEstimate: false,
      confirmations: 0,
      success: null,
      relayed: true,
      submittedAt: r.submittedAt,
    }));
    const sequenced = state.order
      .map((h) => state.txs.get(h))
      .filter(Boolean)
      .map(publicTx);
    return sendJson(res, 200, { txs: [...pending, ...sequenced].slice(0, limit) });
  }

  if (url.pathname === '/api/relay' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 1_000_000) req.destroy();
    });
    req.on('end', async () => {
      try {
        const { rawTx } = JSON.parse(body || '{}');
        if (!rawTx || typeof rawTx !== 'string' || !/^0x[0-9a-fA-F]+$/.test(rawTx)) {
          return sendJson(res, 400, { error: 'body must be { rawTx: "0x<signed transaction hex>" }' });
        }
        const hash = await rpc('eth_sendRawTransaction', [rawTx]);
        if (!state.relayed.has(hash)) {
          state.relayed.set(hash, { submittedAt: Date.now(), rawTx });
        }
        return sendJson(res, 200, { hash, status: 'submitted', note: 'Tracked by this monitor only until it is sequenced.' });
      } catch (e) {
        return sendJson(res, 502, { error: String(e.message || e) });
      }
    });
    return;
  }

  return sendJson(res, 404, { error: 'not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`RTBNXH tx-monitor listening on http://${HOST}:${PORT}`);
  console.log(`RPC: ${RPC_URL} | label: ${CHAIN_LABEL} | confirm depth: ${CONFIRM_DEPTH} | finality lag (estimate): ${FINALITY_LAG_BLOCKS}`);
  pollOnce();
  setInterval(pollOnce, POLL_MS);
});
