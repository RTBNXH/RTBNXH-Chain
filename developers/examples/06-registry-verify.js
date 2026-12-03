'use strict';
/**
 * 06 — Verify a registered app against the authoritative sources
 * (Phase 6 WS3, AppRegistry claim-vs-verification model).
 *
 * Reads the local deployment record (contracts/registry/deployment-local.json)
 * and runs RegistryClient.verifyApp on the activation run's real app
 * inscription:
 *   registry record  →  creating transaction (creator + payload hash)
 *   →  indexer record (only when an indexer is actually reachable).
 *
 * The indexer leg is reported SKIPPED with its reason when no indexer
 * instance answers — a skip is never dressed up as a pass.
 *
 * Run:  node examples/06-registry-verify.js
 * Env:  RPC_URL (default http://127.0.0.1:8547 — the local-activation
 *       Anvil; note ./env.js defaults to :8545 for the other examples),
 *       INDEXER_URL (default http://127.0.0.1:8463).
 */
const path = require('path');
const { ethers } = require('ethers');
const { RegistryClient, IndexerClient } = require('../sdk');
const { ACCOUNT_1 } = require('./env');

const RPC_URL = process.env.RPC_URL || 'http://127.0.0.1:8547';
const INDEXER_URL = process.env.INDEXER_URL || 'http://127.0.0.1:8463';

async function main() {
  const deployment = require(path.join(__dirname, '..', '..', 'contracts', 'registry', 'deployment-local.json'));
  console.log(`deployment record: ${deployment.label}, chain ${deployment.chainId} @ ${RPC_URL}`);
  console.log(`registry:          ${deployment.registryAddress}`);
  console.log(`inscription ID:    ${deployment.inscriptionId} (block ${deployment.inscriptionBlock})`);

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const wallet = new ethers.Wallet(ACCOUNT_1.privateKey, provider); // the inscription's creator (read-only use here)
  const registry = new RegistryClient({ runner: wallet, address: deployment.registryAddress });

  // Direct reads first: record, history, attribution.
  const record = await registry.getApp(deployment.inscriptionId);
  console.log(`\nrecord: "${record.name}" (${record.appType})`);
  console.log(`  registeredBy: ${record.registeredBy}`);
  console.log(`  recordOwner:  ${record.recordOwner}`);
  console.log(`  versions:     ${record.versionCount} (latest ${record.latestVersion.version}, hash ${record.latestVersion.contentHash})`);
  const history = await registry.getVersionHistory(deployment.inscriptionId);
  for (const v of history) console.log(`    v${v.version} @ index ${v.index}: ${v.contentHash} by ${v.recordedBy}`);
  const mine = await registry.appsByCreator(record.registeredBy);
  console.log(`  appsByCreator(${record.registeredBy}): ${mine.length} app(s) — includes this one: ${mine.includes(deployment.inscriptionId)}`);

  // Indexer leg: only include a client if an indexer actually answers.
  // (On the local simulation there is none — the reference indexer has not
  // been run against this Anvil — so this will report SKIPPED.)
  let indexerClient = null;
  let indexerNote = '';
  try {
    const probe = new IndexerClient(INDEXER_URL, { timeoutMs: 2500 });
    await probe.getStats();
    indexerClient = probe;
    indexerNote = `indexer reachable at ${INDEXER_URL} — indexer leg included`;
  } catch (e) {
    indexerNote = `no indexer reachable at ${INDEXER_URL} (${e.message}) — indexer leg SKIPPED, not faked`;
  }
  console.log(`\n${indexerNote}`);

  const verdict = await registry.verifyApp(deployment.inscriptionId, indexerClient);
  console.log('\nverification verdict:');
  for (const c of verdict.checks) {
    console.log(`  [${c.status.toUpperCase().padEnd(7)}] ${c.name}: ${c.detail}`);
  }
  for (const w of verdict.warnings) console.log(`  [WARNING] ${w}`);
  console.log(`\nverified: ${verdict.verified}`);
  if (!verdict.verified) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
