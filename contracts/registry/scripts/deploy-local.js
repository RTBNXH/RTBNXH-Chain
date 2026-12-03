'use strict';
/**
 * Deploy AppRegistry to the LOCAL SIMULATION Anvil (chain 31337 @ :8547)
 * and register the one real app inscription that exists there: the
 * activation run's 218-byte HTML app (ACTIVATION-REPORT §3f).
 *
 * The content hash is NOT copied from anywhere. This script fetches the
 * inscription's creating transaction from the chain, parses its calldata
 * with the SDK's reference data-URI parser (protocol §3.2), and computes
 * SHA-256 over the decoded payload bytes itself. The inscription's ID is
 * its creating transaction hash (protocol §3.3), and registration is sent
 * from that transaction's sender (account #1), so the registry's creator
 * attribution matches the inscription's actual creator.
 *
 * LOCAL SIMULATION ONLY. The signer key is Anvil account #1 — publicly
 * known, DEV-ONLY (see hardhat.config.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('hardhat');

// The activation inscription (chain/local-activation/ACTIVATION-REPORT.md §3f).
const INSCRIPTION_TX = '0xc7f12113f318cf26eda19992167b98b89dde266964ab45157a53619125778543';

// Reference parser from the SDK — the same code the indexer-side checks use.
const { parseDataUri } = require(path.join(__dirname, '..', '..', '..', 'developers', 'sdk', 'inscriptions.js'));

async function main() {
  const [signer] = await ethers.getSigners();
  const network = await ethers.provider.getNetwork();
  console.log(`network: chainId ${network.chainId} via ${hre.network.name}`);
  console.log(`signer (inscription creator): ${signer.address}`);

  // 1. Fetch the creating transaction — the inscription ID is its hash (§3.3).
  const tx = await ethers.provider.getTransaction(INSCRIPTION_TX);
  if (!tx) throw new Error(`inscription tx ${INSCRIPTION_TX} not found on this chain`);
  if (tx.from.toLowerCase() !== signer.address.toLowerCase()) {
    throw new Error(`creator mismatch: inscription creator is ${tx.from}, signer is ${signer.address}`);
  }
  console.log(`inscription tx: ${tx.hash} (block ${tx.blockNumber}, from ${tx.from}, to ${tx.to})`);

  // 2. Parse the calldata as a data URI (§3.2) and hash the decoded payload.
  const parsed = parseDataUri(tx.data);
  if (!parsed) throw new Error('inscription calldata is not a data URI');
  const contentHash = '0x' + crypto.createHash('sha256').update(parsed.content).digest('hex');
  const crossCheck = ethers.sha256(parsed.content);
  if (contentHash !== crossCheck) throw new Error('sha256 cross-check failed');
  console.log(`payload: ${parsed.content.length} bytes, mime ${parsed.mime}, base64 ${parsed.base64}`);
  console.log(`content hash (SHA-256 over decoded payload): ${contentHash}`);

  // App name from the payload itself (its <title>), not invented.
  const titleMatch = parsed.content.toString('utf8').match(/<title>([^<]+)<\/title>/i);
  const name = titleMatch ? titleMatch[1].trim() : 'RTBNXH Local App 001';
  console.log(`app name (from payload <title>): "${name}"`);

  // 3. Deploy the registry.
  const Factory = await ethers.getContractFactory('AppRegistry');
  const registry = await Factory.deploy();
  await registry.waitForDeployment();
  const registryAddress = await registry.getAddress();
  const deployTx = registry.deploymentTransaction();
  console.log(`AppRegistry deployed: ${registryAddress} (tx ${deployTx.hash}, block ${deployTx.blockNumber})`);

  // 4. Register the app: inscription ID = creating tx hash, version 1.0.0.
  const regTx = await registry.registerApp(tx.hash, contentHash, name, parsed.mime, 1, 0, 0);
  const regReceipt = await regTx.wait();
  console.log(`registerApp tx: ${regTx.hash} (block ${regReceipt.blockNumber}, status ${regReceipt.status})`);

  // 5. Read back and assert the on-chain record.
  const app = await registry.getApp(tx.hash);
  const v0 = await registry.getVersion(tx.hash, 0);
  const count = await registry.versionCount(tx.hash);
  console.log(`readback: registeredBy=${app.registeredBy} recordOwner=${app.recordOwner} name="${app.name}" appType=${app.appType}`);
  console.log(`readback: versionCount=${count} v0 hash=${v0.contentHash} version=${v0.versionMajor}.${v0.versionMinor}.${v0.versionPatch}`);
  if (app.registeredBy.toLowerCase() !== tx.from.toLowerCase()) throw new Error('readback creator mismatch');
  if (v0.contentHash.toLowerCase() !== contentHash.toLowerCase()) throw new Error('readback hash mismatch');
  if (count !== 1n) throw new Error('readback version count mismatch');

  // 6. Machine-readable deployment record (the SDK example reads this).
  const record = {
    label: 'LOCAL SIMULATION',
    network: 'anvil8547',
    chainId: Number(network.chainId),
    rpcUrl: 'http://127.0.0.1:8547',
    registryAddress,
    deployTxHash: deployTx.hash,
    deployBlock: deployTx.blockNumber,
    inscriptionId: tx.hash,
    inscriptionBlock: tx.blockNumber,
    inscriptionCreator: tx.from,
    contentHash,
    payloadBytes: parsed.content.length,
    payloadMime: parsed.mime,
    appName: name,
    appType: parsed.mime,
    version: '1.0.0',
    registerTxHash: regTx.hash,
    registerBlock: regReceipt.blockNumber,
    registeredBy: app.registeredBy,
  };
  const outPath = path.join(__dirname, '..', 'deployment-local.json');
  fs.writeFileSync(outPath, JSON.stringify(record, null, 2) + '\n');
  console.log(`wrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
