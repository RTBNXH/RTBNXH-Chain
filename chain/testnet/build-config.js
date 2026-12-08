/**
 * RTBNXH testnet — build + validate the createRollup configuration.
 *
 * Uses ONLY the official @arbitrum/chain-sdk helpers, in dry-run fashion:
 * prepares the chain config and the deployment-params config, resolves
 * maxDataSize for the Arbitrum Sepolia parent, computes the retryable-ticket
 * call value createRollup will require, and estimates the createRollup gas.
 * Submits NOTHING. Outputs land in ./generated/ (no secrets anywhere).
 *
 * Topology (owner-confirmed, Phase 4 directive §2 + ADR-001):
 *   Arbitrum Orbit L3 · parent Arbitrum Sepolia (421614) · gas = ETH
 *   (nativeToken = zero address) · Rollup mode DA (DataAvailabilityCommittee
 *   = false — data posted to the parent chain; NOT AnyTrust/DAC).
 *
 * RE-SCOPE 2026-12-02 (owner funding): baseStake is set explicitly to
 * 0.01 ETH below — a minimal testnet value. The SDK default (1 ETH) was
 * sized for a 1.5 ETH funding target the owner superseded with the actual
 * funding sent (0.131 ETH + 0.1 ETH top-up). The stake is a parameter of
 * the rollup we operate; on this single-operator testnet a minimal stake
 * is sufficient. Every other parameter is unchanged. See
 * DEPLOYMENT-MANIFEST.md addendum (2026-12-02) for the full record.
 */
const fs = require('fs');
const path = require('path');
const { createPublicClient, http, zeroAddress, formatEther, parseEther } = require('viem');
const { arbitrumSepolia } = require('viem/chains');
const {
  prepareChainConfig,
  createRollupPrepareDeploymentParamsConfig,
  createRollupGetRetryablesFeesWithDefaults,
  createRollupPrepareTransactionRequest,
} = require('@arbitrum/chain-sdk');
// Not re-exported from the package root in 0.28.0 and the exports map blocks
// the subpath, so require the SDK's own dist file by path.
const { createRollupGetMaxDataSize } = require('./node_modules/@arbitrum/chain-sdk/dist/createRollupGetMaxDataSize');

const DEPLOYER = '0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5';
const PARENT_CHAIN_ID = 421614; // Arbitrum Sepolia
const PARENT_RPC = process.env.PARENT_RPC_URL || 'https://sepolia-rollup.arbitrum.io/rpc';
// PROPOSED chain ID — verified absent from the chainid.network registry on
// 2026-12-01 (see README). T9 spelling of RTBNXH: R7 T8 B2 N6 X9 H4.
// It becomes a real chain ID only when the rollup is deployed with it.
const RTBNXH_TESTNET_CHAIN_ID = 782694n;

async function main() {
  const publicClient = createPublicClient({
    chain: arbitrumSepolia,
    transport: http(PARENT_RPC),
  });

  const [balance, gasPrice, blockNumber] = await Promise.all([
    publicClient.getBalance({ address: DEPLOYER }),
    publicClient.getGasPrice(),
    publicClient.getBlockNumber(),
  ]);

  // 1. Chain config — Rollup DA (DAC disabled), deployer is initial owner.
  const chainConfig = prepareChainConfig({
    chainId: Number(RTBNXH_TESTNET_CHAIN_ID),
    arbitrum: {
      InitialChainOwner: DEPLOYER,
      DataAvailabilityCommittee: false,
    },
  });

  // 2. Deployment-params config (confirmParams etc. defaulted by the SDK
  //    for the Arbitrum Sepolia parent block time).
  const config = createRollupPrepareDeploymentParamsConfig(publicClient, {
    chainId: RTBNXH_TESTNET_CHAIN_ID,
    owner: DEPLOYER,
    chainConfig,
    // RE-SCOPE 2026-12-02: minimal testnet base stake (SDK default is 1 ETH).
    // Passed through the SDK's own config helper, so the result remains
    // SDK-validated; stakeToken stays the SDK default (WETH on Arb Sepolia).
    baseStake: parseEther('0.01'),
  });

  // 3. maxDataSize for an L2 parent (Arbitrum Sepolia) per the SDK.
  const maxDataSize = createRollupGetMaxDataSize(PARENT_CHAIN_ID);

  // 4. Full createRollup params.
  const createRollupParams = {
    config,
    batchPosters: [DEPLOYER],
    validators: [DEPLOYER],
    nativeToken: zeroAddress, // ETH gas — no custom fee token, no pricer
    deployFactoriesToL2: true,
    maxDataSize,
  };

  // 5. Call value createRollup requires (retryable tickets for the L2
  //    factory deployment, paid in parent ETH because nativeToken = ETH).
  //    This equals createRollupGetCallValue's result whenever
  //    deployFactoriesToL2 is true and nativeToken is the zero address.
  const callValue = await createRollupGetRetryablesFeesWithDefaults(publicClient, {
    account: DEPLOYER,
    nativeToken: zeroAddress,
  });

  // 6. Gas estimate for the createRollup call itself (value stripped so the
  //    zero-balance deployer doesn't trip the value check during estimation;
  //    gas units are what we want).
  let createRollupGas = null;
  let createRollupGasError = null;
  try {
    const request = await createRollupPrepareTransactionRequest({
      params: createRollupParams,
      parentChainPublicClient: publicClient,
    });
    createRollupGas = await publicClient.estimateGas({
      account: DEPLOYER,
      to: request.to,
      data: request.data,
      value: 0n,
    });
  } catch (e) {
    createRollupGasError = String(e && e.message ? e.message : e).slice(0, 400);
  }

  const deploymentCostWei = createRollupGas ? createRollupGas * gasPrice : null;

  const out = {
    generatedAt: new Date().toISOString(),
    sdk: { name: '@arbitrum/chain-sdk', version: JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules/@arbitrum/chain-sdk/package.json'), 'utf8')).version },
    parentChain: {
      name: 'Arbitrum Sepolia',
      chainId: PARENT_CHAIN_ID,
      rpc: PARENT_RPC,
      blockNumber: blockNumber.toString(),
      gasPriceWei: gasPrice.toString(),
      gasPriceGwei: Number(gasPrice) / 1e9,
    },
    deployer: {
      address: DEPLOYER,
      balanceWei: balance.toString(),
      balanceEth: formatEther(balance),
      roles: ['owner', 'initialChainOwner', 'batchPoster', 'validator (testnet only — production separates these)'],
    },
    proposedChainId: RTBNXH_TESTNET_CHAIN_ID.toString(),
    chainConfig,
    createRollupParams: {
      config,
      batchPosters: createRollupParams.batchPosters,
      validators: createRollupParams.validators,
      nativeToken: createRollupParams.nativeToken,
      deployFactoriesToL2: true,
      maxDataSize: maxDataSize.toString(),
    },
    callValueWei: callValue.toString(),
    callValueEth: formatEther(callValue),
    createRollupGasEstimate: createRollupGas ? createRollupGas.toString() : null,
    createRollupGasError,
    createRollupDeploymentCostEth: deploymentCostWei ? formatEther(deploymentCostWei) : null,
  };

  const bigIntReplacer = (_k, v) => (typeof v === 'bigint' ? v.toString() : v);
  const dir = path.join(__dirname, 'generated');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'chain-config.json'), JSON.stringify(chainConfig, bigIntReplacer, 2));
  fs.writeFileSync(path.join(dir, 'deployment-params.json'), JSON.stringify(out.createRollupParams, bigIntReplacer, 2));
  fs.writeFileSync(path.join(dir, 'validation-report.json'), JSON.stringify(out, bigIntReplacer, 2));
  console.log(JSON.stringify(out, bigIntReplacer, 2));
}

main().catch((e) => {
  console.error('build-config failed:', e);
  process.exit(1);
});
