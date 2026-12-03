'use strict';
/**
 * RTBNXH testnet faucet — LOCAL / TESTNET ONLY.
 *
 * Drips a small, configurable amount of ETH from a faucet account to any
 * address that asks, with three abuse controls:
 *   - per-address cooldown (default 24 h)
 *   - per-IP cooldown      (default 24 h)
 *   - a global daily cap   (default 100 drips per UTC day)
 *
 * ⚠ The default faucet key is Hardhat dev account #0 — a PUBLICLY KNOWN,
 * compromised-by-design key. Never fund the faucet account with real
 * assets, never run this against a network with real value, and never
 * reuse the default key anywhere else. On a real testnet, generate a
 * fresh faucet key, fund it with test ETH only, and set FAUCET_PRIVATE_KEY.
 *
 * F-05 hardening (docs/security-scans-phase4.md): startup FAILS CLOSED —
 * with FAUCET_PRIVATE_KEY unset, the faucet refuses to start unless the
 * configured RPC is a local chain (localhost URL or chain ID 31337).
 * POST /faucet bodies are capped at 4 KB (413 on overflow).
 *
 * State is in-memory (a restart resets cooldowns). That is acceptable for
 * a dev/testnet faucet; a production deployment would back the limit
 * store with Redis (see ../../infrastructure) — stated plainly so nobody
 * mistakes this for a hardened service.
 *
 * Endpoints:
 *   POST /faucet   { "address": "0x…" }  → { ok, txHash, amount, … } | 429/400/503
 *   GET  /                               → human status page
 *   GET  /status                         → JSON status
 *
 * Config (env): PORT=8790 RPC_URL=http://127.0.0.1:8545
 *   FAUCET_PRIVATE_KEY=<dev-only key> DRIP_ETH=0.5
 *   COOLDOWN_MS=86400000 DAILY_CAP_DRIPS=100
 */
const http = require('node:http');
const { ethers } = require('ethers');
const { getTransactionCountLatest } = require('../sdk/rpc');

const PORT = Number(process.env.PORT || 8790);
const RPC_URL = process.env.RPC_URL || 'http://127.0.0.1:8545';
const KEY_FROM_ENV = Boolean(process.env.FAUCET_PRIVATE_KEY);
const PRIVATE_KEY = process.env.FAUCET_PRIVATE_KEY ||
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // Hardhat #0 — DEV-ONLY, publicly known
const DRIP_ETH = process.env.DRIP_ETH || '0.5';
const COOLDOWN_MS = Number(process.env.COOLDOWN_MS || 24 * 60 * 60 * 1000);
const DAILY_CAP = Number(process.env.DAILY_CAP_DRIPS || 100);

const provider = new ethers.JsonRpcProvider(RPC_URL);
const wallet = new ethers.Wallet(PRIVATE_KEY, provider);
const dripWei = ethers.parseEther(DRIP_ETH);

// F-05(a) fail-closed key policy: the built-in fallback key above is
// publicly known, so it may only ever be used against a LOCAL chain.
// FAUCET_PRIVATE_KEY unset + non-local RPC (URL not localhost AND chain
// ID not 31337) → refuse to start. An unreachable non-localhost RPC also
// refuses: locality cannot be proven.
function rpcIsLocalhost() {
  try {
    const h = new URL(RPC_URL).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch { return false; }
}

async function assertKeyPolicy() {
  if (KEY_FROM_ENV) return;
  if (rpcIsLocalhost()) {
    console.warn('⚠ FAUCET_PRIVATE_KEY unset — using the publicly known Hardhat #0 dev key against a LOCAL RPC. Never fund this account with real assets.');
    return;
  }
  let chainId = null;
  try { chainId = Number((await provider.getNetwork()).chainId); } catch { /* unreachable — locality unprovable */ }
  if (chainId === 31337) {
    console.warn('⚠ FAUCET_PRIVATE_KEY unset — using the publicly known Hardhat #0 dev key against chain ID 31337 (local). Never fund this account with real assets.');
    return;
  }
  console.error(`REFUSING TO START (F-05): FAUCET_PRIVATE_KEY is not set and RPC_URL (${RPC_URL}) is not a local chain (chain ID ${chainId === null ? 'unreachable/unknown' : chainId}; local = 31337). The built-in fallback key is publicly known — anyone could empty the faucet account. Set FAUCET_PRIVATE_KEY to a fresh testnet-only key.`);
  process.exit(1);
}

const lastByAddress = new Map();
const lastByIp = new Map();
let dayKey = new Date().toISOString().slice(0, 10);
let dripsToday = 0;

function rollDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== dayKey) { dayKey = today; dripsToday = 0; }
}
function cooldownLeft(map, key) {
  const last = map.get(key);
  if (!last) return 0;
  return Math.max(0, COOLDOWN_MS - (Date.now() - last));
}

async function status() {
  rollDay();
  const [balance, network] = await Promise.all([
    provider.getBalance(wallet.address),
    provider.getNetwork(),
  ]);
  return {
    service: 'rtbnxh-faucet',
    warning: 'LOCAL/TESTNET ONLY — the default faucet key is a publicly known dev account. Never fund it with real assets.',
    rpcUrl: RPC_URL,
    chainId: Number(network.chainId),
    faucetAddress: wallet.address,
    faucetBalanceEth: ethers.formatEther(balance),
    dripEth: DRIP_ETH,
    cooldownMs: COOLDOWN_MS,
    dripsToday,
    dailyCapDrips: DAILY_CAP,
    dayUtc: dayKey,
  };
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj, null, 2));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/status') {
      return sendJson(res, 200, await status());
    }
    if (req.method === 'GET' && url.pathname === '/') {
      const s = await status();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>RTBNXH Faucet</title>
<body style="background:#0a0a0f;color:#eee;font-family:monospace;max-width:44em;margin:2em auto;padding:0 1em">
<h1 style="color:#e33">RTBNXH Faucet</h1>
<p style="border:1px solid #e33;padding:.6em">${s.warning}</p>
<p>Network: chainId ${s.chainId} via ${s.rpcUrl}<br>
Faucet account: ${s.faucetAddress}<br>
Faucet balance: ${s.faucetBalanceEth} ETH<br>
Drip: ${s.dripEth} ETH per request · cooldown ${s.cooldownMs} ms per address and per IP<br>
Drips today (UTC ${s.dayUtc}): ${s.dripsToday} / ${s.dailyCapDrips}</p>
<p>POST /faucet with JSON { "address": "0x…" } to request a drip.</p>
</body>`);
    }
    if (req.method === 'POST' && url.pathname === '/faucet') {
      // F-05(b): 4 KB body cap — requests are tiny JSON; anything larger
      // is rejected 413 instead of being buffered without bound.
      let body = '';
      let bodyBytes = 0;
      for await (const chunk of req) {
        bodyBytes += chunk.length;
        if (bodyBytes > 4096) {
          return sendJson(res, 413, { ok: false, error: 'request body too large (max 4096 bytes)' });
        }
        body += chunk;
      }
      let address;
      try { address = JSON.parse(body).address; } catch { /* handled below */ }
      if (!address || !ethers.isAddress(address)) {
        return sendJson(res, 400, { ok: false, error: 'body must be JSON with a valid "address"' });
      }
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').toString().split(',')[0].trim();
      rollDay();
      const addrLeft = cooldownLeft(lastByAddress, address.toLowerCase());
      if (addrLeft > 0) {
        return sendJson(res, 429, { ok: false, error: 'address rate-limited', retryAfterSeconds: Math.ceil(addrLeft / 1000) });
      }
      const ipLeft = cooldownLeft(lastByIp, ip);
      if (ipLeft > 0) {
        return sendJson(res, 429, { ok: false, error: 'IP rate-limited', retryAfterSeconds: Math.ceil(ipLeft / 1000) });
      }
      if (dripsToday >= DAILY_CAP) {
        return sendJson(res, 429, { ok: false, error: 'global daily cap reached', retryAfterSeconds: 86400 });
      }
      const balance = await provider.getBalance(wallet.address);
      if (balance < dripWei + ethers.parseEther('0.01')) {
        return sendJson(res, 503, { ok: false, error: 'faucet balance too low to drip — fund the faucet account (test ETH only)' });
      }
      const nonce = await getTransactionCountLatest(provider, wallet.address);
      const tx = await wallet.sendTransaction({ to: address, value: dripWei, nonce });
      const receipt = await tx.wait();
      if (receipt.status !== 1) return sendJson(res, 500, { ok: false, error: `drip tx ${tx.hash} failed` });
      const now = Date.now();
      lastByAddress.set(address.toLowerCase(), now);
      lastByIp.set(ip, now);
      dripsToday += 1;
      return sendJson(res, 200, {
        ok: true,
        address,
        amountEth: DRIP_ETH,
        txHash: tx.hash,
        blockNumber: receipt.blockNumber,
        dripsToday,
        nextAllowedAt: new Date(now + COOLDOWN_MS).toISOString(),
      });
    }
    return sendJson(res, 404, { ok: false, error: 'routes: POST /faucet, GET /, GET /status' });
  } catch (e) {
    return sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
  }
});

assertKeyPolicy().then(() => {
  server.listen(PORT, () => {
    console.log(`rtbnxh faucet listening on :${PORT} — rpc ${RPC_URL}, drip account ${wallet.address}`);
    console.log('LOCAL/TESTNET ONLY — default key is a publicly known dev account; never fund it with real assets.');
  });
});
