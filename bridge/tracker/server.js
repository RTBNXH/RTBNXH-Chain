'use strict';
/*
 * RTBNXH — Bridge Tracking Service
 *
 * Watches the two chains of the RTBNXH bridge (parent chain and RTBNXH)
 * for bridge events, reconstructs the lifecycle of every retryable
 * ticket (deposit) and every withdrawal from the raw event logs and
 * receipts, and reconciles the parent-side escrow balance against the
 * event-derived expectation.
 *
 * LIFECYCLES (states are derived ONLY from observed events — the
 * tracker never invents a transition):
 *
 *   Deposit (retryable ticket):
 *     created ──► redeemed      TicketCreated on parent, then a redeem
 *                               signal: Redeemed on the child precompile
 *                               (production) or the bridge's redeem /
 *                               credit events (rehearsal contracts).
 *     created ──► expired       Canceled on the child precompile after
 *                               the ticket lifetime lapses (production),
 *                               or the escrow's expiry event (rehearsal).
 *     A failed auto-redeem leaves the ticket in 'created'. A redeemed
 *     ticket can never become 'expired' in this model, matching the
 *     protocol: expiry applies only to unredeemed tickets.
 *
 *   Withdrawal:
 *     initiated ──► challenge   L2ToL1Transaction on RTBNXH (ArbSys),
 *                               then the matching OutboxEntryCreated on
 *                               the parent once the assertion covering
 *                               the withdrawal is posted.
 *     challenge ──► ready       challengePeriodSeconds (config, from the
 *                               rollup's confirmPeriodBlocks) elapsed
 *                               since the outbox entry. Computed at
 *                               read time and labeled an estimate: true
 *                               readiness also requires the assertion to
 *                               be CONFIRMED, which the Outbox enforces
 *                               on-chain at execution time.
 *     ready ──► executed        OutBoxTransactionExecuted on the parent.
 *
 * No heavy dependencies: plain Node http + hand-rolled JSON-RPC, same
 * pattern as services/tx-monitor. Event decoding is driven entirely by
 * the config's event tables (signature, topic0, ordered field lists) —
 * production tables live in arbitrum-events.json; the rehearsal writes
 * its own config pointing at rehearsal-only contracts.
 *
 * Config (environment):
 *   TRACKER_CONFIG   path to config JSON (default ./tracker-config.json)
 *   PORT             overrides config.port (default 8791)
 *
 * Config JSON:
 *   {
 *     "port": 8791, "pollMs": 1000,
 *     "challengePeriodSeconds": 549000,        // production withdrawals
 *     "escrow": { "chain": "parent", "contractRole": "parent-bridge" },
 *     "chains": [
 *       { "name": "parent", "label": "Parent", "rpcUrl": "http://...",
 *         "startBlock": 0,
 *         "contracts": [ { "address": "0x...", "role": "parent-bridge",
 *                          "events": [ { "name": "...", "signature": "...",
 *                                        "topic0": "0x...", "kind": "...",
 *                                        "indexed": ["ticketId:uint256"],
 *                                        "nonIndexed": ["amount:uint256"] } ] } ] },
 *       { "name": "child", ... }
 *     ]
 *   }
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = process.env.TRACKER_CONFIG || path.join(__dirname, 'tracker-config.json');
const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const PORT = parseInt(process.env.PORT || cfg.port || '8791', 10);
const POLL_MS = parseInt(cfg.pollMs || '1000', 10);
const CHALLENGE_PERIOD_SECONDS = parseInt(cfg.challengePeriodSeconds || '0', 10);

// ---------------------------------------------------------------------------
// Minimal JSON-RPC client (one per chain)
// ---------------------------------------------------------------------------
function makeRpc(rpcUrl) {
  const u = new URL(rpcUrl);
  const lib = u.protocol === 'https:' ? require('https') : http;
  let id = 0;
  return function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params });
      const req = lib.request(
        {
          hostname: u.hostname,
          port: u.port || (u.protocol === 'https:' ? 443 : 80),
          path: u.pathname + u.search,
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
  };
}

// ---------------------------------------------------------------------------
// ABI word decoding for the configured event tables
// ---------------------------------------------------------------------------
function decodeWord(type, wordHex) {
  const w = wordHex.replace(/^0x/, '').padStart(64, '0');
  switch (type) {
    case 'address':
      return '0x' + w.slice(24).toLowerCase();
    case 'uint256':
    case 'uint64':
    case 'uint8':
      return BigInt('0x' + w).toString(10);
    case 'bytes32':
      return '0x' + w.toLowerCase();
    case 'bool':
      return BigInt('0x' + w) !== 0n;
    default:
      return '0x' + w.toLowerCase();
  }
}

function decodeLog(evDef, log) {
  const fields = {};
  const indexed = evDef.indexed || [];
  const nonIndexed = evDef.nonIndexed || [];
  indexed.forEach((spec, i) => {
    const [name, type] = spec.split(':');
    const topic = log.topics[i + 1];
    if (topic) fields[name] = decodeWord(type, topic);
  });
  const data = (log.data || '0x').replace(/^0x/, '');
  let cursor = 0; // in hex chars, head region
  nonIndexed.forEach((spec) => {
    const [name, type] = spec.split(':');
    const word = data.slice(cursor, cursor + 64);
    if (type === 'bytes') {
      // dynamic: head word is an offset into data
      const off = Number(BigInt('0x' + (word || '0'))) * 2;
      const len = Number(BigInt('0x' + (data.slice(off, off + 64) || '0')));
      fields[name] = { byteLength: len };
    } else {
      fields[name] = decodeWord(type, word);
    }
    cursor += 64;
  });
  return fields;
}

// ---------------------------------------------------------------------------
// Chain watchers
// ---------------------------------------------------------------------------
const chains = cfg.chains.map((c) => ({
  ...c,
  rpc: makeRpc(c.rpcUrl),
  head: -1,
  scannedTo: (c.startBlock || 1) - 1,
  blockTs: new Map(), // blockNumber -> unix seconds
  eventByTopic: new Map(), // topic0 -> {contract, evDef}
}));
for (const ch of chains) {
  for (const contract of ch.contracts || []) {
    for (const evDef of contract.events || []) {
      ch.eventByTopic.set(evDef.topic0.toLowerCase(), { contract, evDef });
    }
  }
}

const eventStore = []; // {chain, blockNumber, blockTimestamp, txHash, logIndex, contractRole, name, kind, fields}
const seenLogs = new Set();

async function blockTimestamp(ch, n) {
  if (ch.blockTs.has(n)) return ch.blockTs.get(n);
  const b = await ch.rpc('eth_getBlockByNumber', ['0x' + n.toString(16), false]);
  const ts = b ? parseInt(b.timestamp, 16) : 0;
  ch.blockTs.set(n, ts);
  return ts;
}

async function scanChain(ch) {
  const headHex = await ch.rpc('eth_blockNumber', []);
  const head = parseInt(headHex, 16);
  ch.head = head;
  const from = ch.scannedTo + 1;
  if (from > head) return;
  const addresses = (ch.contracts || []).map((c) => c.address);
  if (!addresses.length) { ch.scannedTo = head; return; }
  const logs = await ch.rpc('eth_getLogs', [{
    fromBlock: '0x' + from.toString(16),
    toBlock: '0x' + head.toString(16),
    address: addresses,
  }]);
  for (const log of logs || []) {
    const key = ch.name + ':' + log.transactionHash + ':' + parseInt(log.logIndex, 16);
    if (seenLogs.has(key)) continue;
    const hit = ch.eventByTopic.get((log.topics[0] || '').toLowerCase());
    if (!hit) continue;
    seenLogs.add(key);
    const bn = parseInt(log.blockNumber, 16);
    eventStore.push({
      chain: ch.name,
      blockNumber: bn,
      blockTimestamp: await blockTimestamp(ch, bn),
      txHash: log.transactionHash,
      logIndex: parseInt(log.logIndex, 16),
      contractRole: hit.contract.role,
      contractAddress: log.address,
      name: hit.evDef.name,
      kind: hit.evDef.kind,
      fields: decodeLog(hit.evDef, log),
    });
  }
  ch.scannedTo = head;
}

// ---------------------------------------------------------------------------
// State derivation — fold the event store into tickets and withdrawals
// ---------------------------------------------------------------------------
function fold() {
  const tickets = new Map();
  const withdrawals = new Map();
  const totals = {
    depositsWei: 0n, expiredRefundsWei: 0n, withdrawalsExecutedWei: 0n,
    depositsCount: 0, redeemedCount: 0, expiredCount: 0,
    withdrawalsInitiatedCount: 0, withdrawalsExecutedCount: 0,
  };
  const evs = [...eventStore].sort((a, b) =>
    a.blockTimestamp - b.blockTimestamp || (a.chain < b.chain ? -1 : 1) || a.logIndex - b.logIndex);

  const getTicket = (id) => {
    if (!tickets.has(id)) tickets.set(id, { ticketId: id, state: 'unknown', history: [] });
    return tickets.get(id);
  };
  const getWithdrawal = (id) => {
    if (!withdrawals.has(id)) withdrawals.set(id, { withdrawalId: id, state: 'unknown', history: [] });
    return withdrawals.get(id);
  };

  for (const ev of evs) {
    const f = ev.fields;
    switch (ev.kind) {
      case 'deposit-created': {
        const t = getTicket(String(f.ticketId));
        t.from = f.from || f.user; t.to = f.to; t.amountWei = f.value || f.amount;
        t.createdAt = ev.blockTimestamp; t.createdTx = ev.txHash; t.createdChain = ev.chain;
        if (t.state === 'unknown') t.state = 'created';
        t.history.push(ev);
        totals.depositsWei += BigInt(t.amountWei || '0');
        totals.depositsCount++;
        break;
      }
      case 'deposit-created-child': {
        const t = getTicket(String(f.ticketId));
        t.childTicketSeen = true;
        t.history.push(ev);
        break;
      }
      case 'deposit-redeemed':
      case 'deposit-credited': {
        const t = getTicket(String(f.ticketId));
        if (ev.kind === 'deposit-credited') { t.creditedTo = f.to; t.creditedAmountWei = f.amount; }
        if (t.state !== 'redeemed') { t.state = 'redeemed'; totals.redeemedCount++; }
        t.redeemedTx = ev.txHash; t.redeemedChain = ev.chain;
        t.history.push(ev);
        break;
      }
      case 'deposit-expired': {
        const t = getTicket(String(f.ticketId));
        if (t.state !== 'redeemed') {
          if (t.state !== 'expired') { t.state = 'expired'; totals.expiredCount++; }
          const refund = f.refundAmount != null ? BigInt(f.refundAmount) : BigInt(t.amountWei || '0');
          totals.expiredRefundsWei += refund;
          t.refundWei = refund.toString(10);
        }
        t.history.push(ev);
        break;
      }
      case 'withdrawal-initiated': {
        const id = String(f.withdrawalId != null ? f.withdrawalId : f.uniqueId);
        const w = getWithdrawal(id);
        w.from = f.from || f.caller; w.to = f.to || f.destination;
        w.amountWei = f.amount || f.callvalue;
        w.batchNumber = f.batchNumber;
        if (w.state === 'unknown') w.state = 'initiated';
        w.initiatedAt = ev.blockTimestamp; w.initiatedTx = ev.txHash;
        w.history.push(ev);
        totals.withdrawalsInitiatedCount++;
        break;
      }
      case 'withdrawal-registered': {
        const w = getWithdrawal(String(f.withdrawalId));
        w.from = w.from || f.from; w.to = w.to || f.to; w.amountWei = w.amountWei || f.amount;
        w.challengeEndsAt = Number(f.challengeEndsAt);
        if (w.state === 'unknown' || w.state === 'initiated') w.state = 'challenge';
        w.registeredTx = ev.txHash;
        w.history.push(ev);
        break;
      }
      case 'outbox-entry-created': {
        // Link to withdrawals whose batchNumber matches: their assertion
        // is now posted; the challenge window starts at this entry.
        for (const w of withdrawals.values()) {
          if (w.batchNumber != null && String(w.batchNumber) === String(f.batchNum)) {
            if (w.state === 'initiated') w.state = 'challenge';
            if (CHALLENGE_PERIOD_SECONDS > 0) w.challengeEndsAt = ev.blockTimestamp + CHALLENGE_PERIOD_SECONDS;
            w.outboxEntryTx = ev.txHash;
            w.history.push(ev);
          }
        }
        break;
      }
      case 'withdrawal-finalized': {
        const id = String(f.withdrawalId != null ? f.withdrawalId : f.transactionIndex);
        const w = getWithdrawal(id);
        w.to = w.to || f.to;
        if (w.state !== 'executed') {
          w.state = 'executed';
          totals.withdrawalsExecutedCount++;
          totals.withdrawalsExecutedWei += BigInt(w.amountWei || f.amount || '0');
        }
        w.executedTx = ev.txHash;
        w.history.push(ev);
        break;
      }
      default:
        break; // informational kinds (message-delivered, token gateways, …)
    }
  }
  return { tickets, withdrawals, totals };
}

function effectiveWithdrawalState(w, nowSec) {
  if (w.state === 'challenge' && w.challengeEndsAt && nowSec >= w.challengeEndsAt) return 'ready';
  return w.state;
}

function publicTicket(t) {
  const { history, ...rest } = t;
  return { ...rest, history: history.map(stripEvent) };
}
function publicWithdrawal(w, nowSec) {
  const { history, ...rest } = w;
  return { ...rest, state: effectiveWithdrawalState(w, nowSec), stateBeforeReadyCheck: w.state, history: history.map(stripEvent) };
}
function stripEvent(ev) {
  return { chain: ev.chain, blockNumber: ev.blockNumber, blockTimestamp: ev.blockTimestamp, txHash: ev.txHash, name: ev.name, kind: ev.kind, fields: ev.fields };
}

// ---------------------------------------------------------------------------
// HTTP API
// ---------------------------------------------------------------------------
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    const nowSec = Math.floor(Date.now() / 1000);

    if (url.pathname === '/api/bridge/status') {
      const { tickets, withdrawals } = fold();
      return sendJson(res, 200, {
        service: 'rtbnxh-bridge-tracker',
        chains: chains.map((c) => ({ name: c.name, label: c.label || c.name, rpcUrl: c.rpcUrl, head: c.head, scannedTo: c.scannedTo })),
        eventsObserved: eventStore.length,
        tickets: tickets.size,
        withdrawals: withdrawals.size,
        challengePeriodSeconds: CHALLENGE_PERIOD_SECONDS,
      });
    }

    if (url.pathname === '/api/bridge/tickets') {
      const { tickets } = fold();
      return sendJson(res, 200, { tickets: [...tickets.values()].map(publicTicket) });
    }

    if (url.pathname === '/api/bridge/withdrawals') {
      const { withdrawals } = fold();
      return sendJson(res, 200, { withdrawals: [...withdrawals.values()].map((w) => publicWithdrawal(w, nowSec)) });
    }

    if (url.pathname === '/api/bridge/reconciliation') {
      const { totals } = fold();
      let escrowActual = null, escrowChain = null, escrowAddress = null;
      if (cfg.escrow) {
        const ch = chains.find((c) => c.name === cfg.escrow.chain);
        const contract = ch && (ch.contracts || []).find((c) => c.role === cfg.escrow.contractRole);
        if (ch && contract) {
          escrowChain = ch.name; escrowAddress = contract.address;
          escrowActual = BigInt(await ch.rpc('eth_getBalance', [contract.address, 'latest']));
        }
      }
      const expected = totals.depositsWei - totals.expiredRefundsWei - totals.withdrawalsExecutedWei;
      return sendJson(res, 200, {
        depositsWei: totals.depositsWei.toString(10),
        depositsCount: totals.depositsCount,
        redeemedCount: totals.redeemedCount,
        expiredCount: totals.expiredCount,
        expiredRefundsWei: totals.expiredRefundsWei.toString(10),
        withdrawalsInitiatedCount: totals.withdrawalsInitiatedCount,
        withdrawalsExecutedCount: totals.withdrawalsExecutedCount,
        withdrawalsExecutedWei: totals.withdrawalsExecutedWei.toString(10),
        escrow: {
          chain: escrowChain, address: escrowAddress,
          actualWei: escrowActual == null ? null : escrowActual.toString(10),
          expectedWei: expected.toString(10),
          match: escrowActual == null ? null : escrowActual === expected,
          formula: 'expected = deposits - expiredRefunds - withdrawalsExecuted (all event-derived); actual = eth_getBalance(escrow contract)',
        },
      });
    }

    if (parts[0] === 'api' && parts[1] === 'bridge' && parts[2] === 'txs' && parts[3]) {
      const hash = parts[3].toLowerCase();
      const results = [];
      for (const ch of chains) {
        let tx = null, receipt = null;
        try { tx = await ch.rpc('eth_getTransactionByHash', [hash]); } catch { /* not here */ }
        if (tx) {
          try { receipt = await ch.rpc('eth_getTransactionReceipt', [hash]); } catch { /* pending */ }
          const decoded = [];
          if (receipt) {
            for (const log of receipt.logs || []) {
              const hit = ch.eventByTopic.get((log.topics[0] || '').toLowerCase());
              if (hit) decoded.push({ name: hit.evDef.name, kind: hit.evDef.kind, contractRole: hit.contract.role, fields: decodeLog(hit.evDef, log) });
            }
          }
          results.push({
            chain: ch.name,
            transaction: { hash: tx.hash, from: tx.from, to: tx.to, valueWei: BigInt(tx.value).toString(10), blockNumber: tx.blockNumber ? parseInt(tx.blockNumber, 16) : null },
            receipt: receipt ? { status: receipt.status === '0x1' ? 'success' : 'reverted', blockNumber: parseInt(receipt.blockNumber, 16), gasUsed: BigInt(receipt.gasUsed).toString(10) } : null,
            bridgeEvents: decoded,
          });
        }
      }
      const { tickets, withdrawals } = fold();
      const related = { tickets: [], withdrawals: [] };
      for (const t of tickets.values()) if (t.history.some((e) => e.txHash.toLowerCase() === hash)) related.tickets.push(publicTicket(t));
      for (const w of withdrawals.values()) if (w.history.some((e) => e.txHash.toLowerCase() === hash)) related.withdrawals.push(publicWithdrawal(w, nowSec));
      if (!results.length && !related.tickets.length && !related.withdrawals.length) {
        return sendJson(res, 404, { error: 'transaction not found on any watched chain', hash });
      }
      return sendJson(res, 200, { hash, results, related });
    }

    if (parts[0] === 'api' && parts[1] === 'bridge' && parts[2] === 'address' && parts[3]) {
      const addr = parts[3].toLowerCase();
      const { tickets, withdrawals } = fold();
      const t = [...tickets.values()].filter((x) => (x.from || '').toLowerCase() === addr || (x.to || '').toLowerCase() === addr || (x.creditedTo || '').toLowerCase() === addr).map(publicTicket);
      const w = [...withdrawals.values()].filter((x) => (x.from || '').toLowerCase() === addr || (x.to || '').toLowerCase() === addr).map((x) => publicWithdrawal(x, nowSec));
      return sendJson(res, 200, { address: addr, tickets: t, withdrawals: w });
    }

    return sendJson(res, 404, { error: 'not found', routes: ['/api/bridge/status', '/api/bridge/tickets', '/api/bridge/withdrawals', '/api/bridge/txs/:hash', '/api/bridge/address/:addr', '/api/bridge/reconciliation'] });
  } catch (e) {
    return sendJson(res, 500, { error: String(e && e.message || e) });
  }
});

// ---------------------------------------------------------------------------
// Poll loop
// ---------------------------------------------------------------------------
let scanning = false;
async function tick() {
  if (scanning) return;
  scanning = true;
  try {
    for (const ch of chains) await scanChain(ch);
  } catch (e) {
    console.error('scan error:', e.message);
  } finally {
    scanning = false;
  }
}

server.listen(PORT, async () => {
  console.log(`rtbnxh-bridge-tracker listening on :${PORT}`);
  for (const ch of chains) console.log(`  chain ${ch.name}: ${ch.rpcUrl} (from block ${ch.startBlock || 0})`);
  await tick();
  setInterval(tick, POLL_MS);
});
