'use strict';
/**
 * Integration proof for the SDK mint-address fix (2026-12-01).
 *
 * On a FRESH local Anvil (chain 31337), an RtbnxhClient constructed
 * WITHOUT a mintAddress inscribes content; the hardened reference indexer
 * then scans the chain and must attribute first ownership to the CREATOR
 * (spec §4.1: a creation addressed to the chain's mint address is owned
 * by its sender). Before the fix, the client sent creations to the 4663
 * mint address, and the indexer — applying chain 31337's own mint address
 * (0x…31337) — attributed the inscription to that dead 4663 address.
 *
 * Run:  node test/mint-address.integration.js
 * Needs: anvil (~/.foundry/bin/anvil) and the indexer in ../../indexer.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RtbnxhClient, IndexerClient } = require('../sdk');
const { ACCOUNT_0, ACCOUNT_1 } = require('../examples/env');

const CHAIN_ID = 31337;
const ANVIL_PORT = 8571;
const INDEXER_PORT = 8471;
const RPC_URL = `http://127.0.0.1:${ANVIL_PORT}`;
const INDEXER_URL = `http://127.0.0.1:${INDEXER_PORT}`;
const ANVIL = path.join(os.homedir(), '.foundry', 'bin', 'anvil');
const INDEXER_DIR = path.join(__dirname, '..', '..', 'indexer');
const EXPECTED_MINT = '0x0000000000000000000000000000000000031337';
const APP = '<!doctype html><meta charset="utf-8"><title>Mint Fix Proof</title><p>first owner = creator</p>';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lc = (a) => String(a).toLowerCase();
let failures = 0;
function verdict(label, ok, detail) {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

function runIndexerScan(dbPath, from, to) {
  return new Promise((resolve, reject) => {
    const args = ['src/cli.js', 'scan', '--chain', String(CHAIN_ID), '--rpc', RPC_URL,
      '--db', dbPath, '--from', String(from), '--to', String(to), '--start-number', '0',
      '--note', 'mint-address fix proof'];
    const proc = spawn('node', args, { cwd: INDEXER_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('exit', (code) => {
      if (code !== 0) return reject(new Error(`indexer scan exited ${code}: ${err || out}`));
      const m = out.match(/SCAN COMPLETE (\{.*\})/);
      if (!m) return reject(new Error(`indexer scan: no SCAN COMPLETE line:\n${out}`));
      resolve(JSON.parse(m[1]));
    });
  });
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtbnxh-mintfix-'));
  const dbPath = path.join(tmp, 'indexer-31337.db');
  const anvil = spawn(ANVIL, ['--port', String(ANVIL_PORT), '--chain-id', String(CHAIN_ID), '--silent'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  let server = null;
  try {
    // NO mintAddress passed — the configuration that was broken.
    const client = new RtbnxhClient({ rpcUrl: RPC_URL, privateKey: ACCOUNT_0.privateKey });
    for (let i = 0; i < 100; i++) {
      try { if ((await client.getChainId()) === CHAIN_ID) break; } catch { /* not up */ }
      await sleep(100);
    }
    verdict('fresh Anvil up on chain 31337', (await client.getChainId()) === CHAIN_ID);
    verdict('client starts with no assumed mint address', client.mintAddress === null);

    const { hash, inscriptionId } = await client.inscribe(APP, { mime: 'text/html' });
    verdict('derived mint address cached on the client', lc(client.mintAddress) === EXPECTED_MINT,
      `client.mintAddress = ${client.mintAddress}`);

    const tx = await client.getTransaction(hash);
    verdict('inscription tx addressed to the chain-31337 mint address', lc(tx.to) === EXPECTED_MINT,
      `tx.to = ${tx.to}`);
    verdict('inscription tx sent by the creator', lc(tx.from) === lc(ACCOUNT_0.address),
      `tx.from = ${tx.from}`);

    // Advance past the indexer's confirmation depth, then index the chain.
    for (let i = 0; i < 3; i++) await (await client.sendEth(ACCOUNT_1.address, '0.001')).wait();
    const tip = await client.getBlockNumber();
    const scan = await runIndexerScan(dbPath, 0, tip);
    verdict('indexer scan found exactly one valid inscription', scan.counters.valid === 1,
      `valid=${scan.counters.valid}`);

    server = spawn('node', ['src/cli.js', 'serve', '--chain', String(CHAIN_ID), '--db', dbPath,
      '--port', String(INDEXER_PORT)], { cwd: INDEXER_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
    const indexer = new IndexerClient(INDEXER_URL, { timeoutMs: 2000 });
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { await indexer.getStats(); up = true; } catch { await sleep(100); }
    }
    verdict('indexer API up', up);

    const rows = (res) => (Array.isArray(res) ? res : (res.items || res.inscriptions || []));
    const mine = rows(await indexer.getAddressInscriptions(ACCOUNT_0.address));
    const mineRow = mine.find((r) => lc(r.id || '') === lc(inscriptionId));
    verdict('indexer attributes the inscription to its creator (first owner)',
      Boolean(mineRow) && lc(mineRow.owner || '') === lc(ACCOUNT_0.address)
        && lc(mineRow.initial_owner || '') === lc(ACCOUNT_0.address),
      `creator ${ACCOUNT_0.address} holds ${mine.length} inscription(s), owner=${mineRow ? mineRow.owner : 'n/a'}`);

    const deadList = rows(await indexer.getAddressInscriptions('0x0000000000000000000000000000000000004663'));
    verdict('the 4663 mint address owns nothing on this chain', deadList.length === 0,
      `4663 address holds ${deadList.length} inscription(s)`);
  } finally {
    if (server) server.kill();
    anvil.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
