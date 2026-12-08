/**
 * RTBNXH testnet — public testnet deployment (Arbitrum Orbit L3 on
 * Arbitrum Sepolia). Official workflow via @arbitrum/chain-sdk.
 *
 * SAFETY GATES, in order — the script refuses to proceed past any failure:
 *   1. Config present (run build-config.js first).
 *   2. Parent RPC reachable and chain ID == 421614 (Arbitrum Sepolia).
 *   3. FUNDING GATE: deployer balance must be >= FUNDING_TARGET (below).
 *      This is the gate the current 0-balance deployer fails — by design.
 *   4. If DEPLOYER_PRIVATE_KEY is set, its address must equal the expected
 *      deployer. The key comes from the environment ONLY; it is never
 *      written to disk, logged, or committed.
 *   5. Submission happens ONLY with an explicit `--execute` flag.
 *      Default mode is --dry-run: every check, no submission.
 *
 * Usage:
 *   node deploy-testnet.js              # dry-run (checks only)
 *   node deploy-testnet.js --dry-run    # same
 *   DEPLOYER_PRIVATE_KEY=0x... node deploy-testnet.js --execute
 *
 * On a successful --execute it writes:
 *   generated/deployment-output.json    (rollup + core contract addresses)
 *   generated/node-config/              (chain info + Nitro node config for
 *                                        the Docker host that will run it)
 */
const fs = require('fs');
const path = require('path');
const { createPublicClient, createWalletClient, http, zeroAddress, formatEther, parseEther } = require('viem');
const { arbitrumSepolia } = require('viem/chains');
const { privateKeyToAccount } = require('viem/accounts');
const sdk = require('@arbitrum/chain-sdk');

const EXPECTED_DEPLOYER = '0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5';
const PARENT_CHAIN_ID = 421614;
const PARENT_RPC = process.env.PARENT_RPC_URL || 'https://sepolia-rollup.arbitrum.io/rpc';

// FUNDING TARGET — RE-SCOPED 2026-12-02 (owner funding decision; the
// original 1.5 ETH target assumed a 1 ETH base stake — see
// DEPLOYMENT-MANIFEST.md addendum 2026-12-02 for the full record):
//   retryable-ticket call value  0.125 ETH  (SDK worst-case default; the SDK
//                                            live-computes it at execution)
//   createRollup tx gas          0.010 ETH  (allowance at ~0.02 gwei parent gas)
//   validator base stake         0.010 ETH  (re-scoped baseStake; WETH on Arb
//                                            Sepolia; posted at node start)
//   batch-poster/ops buffer      0.055 ETH
//   ------------------------------------------------------------
//   TOTAL                        0.200 Sepolia ETH
const FUNDING_TARGET = parseEther('0.2');

async function main() {
  const execute = process.argv.includes('--execute');
  console.log(`RTBNXH testnet deployment — mode: ${execute ? 'EXECUTE' : 'DRY-RUN (no submission)'}`);

  // Gate 1: config
  const paramsPath = path.join(__dirname, 'generated', 'deployment-params.json');
  if (!fs.existsSync(paramsPath)) {
    throw new Error('generated/deployment-params.json missing — run `node build-config.js` first.');
  }
  const saved = JSON.parse(fs.readFileSync(paramsPath, 'utf8'));
  console.log(`✓ config loaded: proposed chain ID ${saved.config.chainId}, parent ${PARENT_CHAIN_ID}`);

  // Gate 2: parent RPC + chain ID
  const publicClient = createPublicClient({ chain: arbitrumSepolia, transport: http(PARENT_RPC) });
  const chainId = await publicClient.getChainId();
  if (chainId !== PARENT_CHAIN_ID) throw new Error(`Parent RPC chain ID ${chainId} != ${PARENT_CHAIN_ID}`);
  const gasPrice = await publicClient.getGasPrice();
  console.log(`✓ parent RPC reachable: Arbitrum Sepolia, gas price ${Number(gasPrice) / 1e9} gwei`);

  // Gate 3: funding
  const balance = await publicClient.getBalance({ address: EXPECTED_DEPLOYER });
  console.log(`  deployer ${EXPECTED_DEPLOYER}`);
  console.log(`  balance:  ${formatEther(balance)} Sepolia ETH`);
  console.log(`  required: ${formatEther(FUNDING_TARGET)} Sepolia ETH (funding target, estimate)`);
  if (balance < FUNDING_TARGET) {
    console.log(`✗ FUNDING GATE: balance is short by ${formatEther(FUNDING_TARGET - balance)} Sepolia ETH. Refusing to proceed.`);
    process.exit(2);
  }
  console.log('✓ funding gate passed');

  // Gate 4: key/address match (only when a key is provided)
  const key = process.env.DEPLOYER_PRIVATE_KEY;
  let account = null;
  if (key) {
    account = privateKeyToAccount(key);
    if (account.address.toLowerCase() !== EXPECTED_DEPLOYER.toLowerCase()) {
      throw new Error(`DEPLOYER_PRIVATE_KEY controls ${account.address}, expected ${EXPECTED_DEPLOYER}. Refusing.`);
    }
    console.log('✓ deployer key matches expected address');
  }

  if (!execute) {
    console.log('DRY-RUN complete: all checks performed, nothing submitted.');
    return;
  }
  if (!account) throw new Error('--execute requires DEPLOYER_PRIVATE_KEY in the environment.');

  // ---- EXECUTION PATH (not run during preparation; requires the gates above)
  // SDK API NOTE (corrected 2026-12-02 at execution): @arbitrum/chain-sdk
  // 0.28.0's createRollup takes { params, account, parentChainPublicClient }
  // — a viem account object, NOT a wallet client — signs via
  // account.signTransaction, and returns { transaction, transactionReceipt,
  // coreContracts }. The original version of this block passed a wallet
  // client under a `parentChainWalletClient` key the SDK never reads, so
  // `account` was undefined inside the SDK and the first execution attempt
  // failed during request preparation ("Cannot read properties of
  // undefined (reading 'address')") BEFORE anything was signed or
  // submitted — verified on-chain (deployer nonce remained 0, balance
  // untouched). No wallet client is needed on the 0.28 path.

  // Rebuild the SDK-validated params with BigInts restored.
  const cfg = saved.config;
  const bigKeys = ['chainId', 'confirmPeriodBlocks', 'challengeGracePeriodBlocks', 'minimumAssertionPeriod', 'validatorAfkBlocks', 'baseStake', 'dataCostEstimate', 'genesisInboxCount', 'layerZeroBlockEdgeHeight', 'layerZeroBigStepEdgeHeight', 'layerZeroSmallStepEdgeHeight'];
  for (const k of bigKeys) if (cfg[k] !== undefined) cfg[k] = BigInt(cfg[k]);
  for (const k of ['threshold', 'max', 'replenishRateInBasis']) cfg.bufferConfig[k] = BigInt(cfg.bufferConfig[k]);
  for (const k of ['delayBlocks', 'futureBlocks', 'delaySeconds', 'futureSeconds']) cfg.sequencerInboxMaxTimeVariation[k] = BigInt(cfg.sequencerInboxMaxTimeVariation[k]);
  cfg.miniStakeValues = cfg.miniStakeValues.map(BigInt);
  cfg.genesisAssertionState.globalState.u64Vals = cfg.genesisAssertionState.globalState.u64Vals.map(BigInt);

  const createRollupParams = {
    config: cfg,
    batchPosters: saved.batchPosters,
    validators: saved.validators,
    nativeToken: zeroAddress,
    deployFactoriesToL2: true,
    maxDataSize: BigInt(saved.maxDataSize),
  };

  console.log('Submitting createRollup…');
  const { transactionReceipt, coreContracts } = await sdk.createRollup({
    params: createRollupParams,
    account,
    parentChainPublicClient: publicClient,
  });
  const txHash = transactionReceipt.transactionHash;
  console.log('createRollup tx:', txHash);
  console.log('core contracts:', coreContracts);

  // Node configuration for the Docker host (chain info + node config).
  const chainConfig = JSON.parse(cfg.chainConfig);
  const nodeConfig = sdk.prepareNodeConfig({
    chainName: 'RTBNXH Testnet',
    chainConfig,
    coreContracts,
    batchPosterPrivateKey: process.env.BATCH_POSTER_PRIVATE_KEY, // env only; placeholder on testnet = deployer key is acceptable ONLY if the owner accepts the testnet role consolidation — see README
    validatorPrivateKey: process.env.VALIDATOR_PRIVATE_KEY,
    stakeToken: cfg.stakeToken,
    parentChainId: PARENT_CHAIN_ID,
    parentChainIsArbitrum: true,
    parentChainRpcUrl: PARENT_RPC,
  });

  const outDir = path.join(__dirname, 'generated');
  fs.writeFileSync(path.join(outDir, 'deployment-output.json'), JSON.stringify({
    deployedAt: new Date().toISOString(),
    parentChainId: PARENT_CHAIN_ID,
    chainId: String(cfg.chainId),
    createRollupTxHash: txHash,
    coreContracts,
  }, null, 2));
  const nodeDir = path.join(outDir, 'node-config');
  fs.mkdirSync(nodeDir, { recursive: true });
  fs.writeFileSync(path.join(nodeDir, 'node-config.json'), JSON.stringify(nodeConfig, null, 2));
  console.log('Wrote generated/deployment-output.json and generated/node-config/node-config.json');
  console.log('NEXT: start the Nitro node on a Docker host with this config, then Blockscout, then the indexer under the new chain namespace (see README).');
}

main().catch((e) => {
  console.error('deploy-testnet failed:', e.message || e);
  process.exit(1);
});
