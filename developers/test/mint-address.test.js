'use strict';
/**
 * Unit proofs for the SDK mint-address fix (2026-12-01).
 *
 * Bug: RtbnxhClient defaulted its §4.1 mint address to the 4663 constant
 * (DEFAULT_MINT_ADDRESS), so on any other chain inscriptions were sent to
 * the wrong mint address and the indexer attributed first ownership to
 * that dead address instead of the sender.
 *
 * Fix: the client derives the mint address from the connected chain ID
 * via mintAddressFor() — spec §2's pattern, the chain ID's DECIMAL digits
 * in the low bytes, mirroring indexer/src/chains.js exactly. An explicit
 * mintAddress option still overrides.
 *
 * Run:  node test/mint-address.test.js     (no node/RPC needed)
 */
const assert = require('node:assert');
const { mintAddressFor, DEFAULT_MINT_ADDRESS, RtbnxhClient } = require('../sdk');

let passed = 0;
function eq(actual, expected, label) {
  assert.strictEqual(actual, expected, `${label}: expected ${expected}, got ${actual}`);
  passed++;
  console.log(`ok ${passed} - ${label}`);
}
function neq(actual, unexpected, label) {
  assert.notStrictEqual(actual, unexpected, `${label}: must not equal ${unexpected}`);
  passed++;
  console.log(`ok ${passed} - ${label}`);
}

// --- mintAddressFor: literal expected addresses -------------------------
eq(mintAddressFor(4663), '0x0000000000000000000000000000000000004663', 'chain 4663 mint address');
eq(mintAddressFor(31337), '0x0000000000000000000000000000000000031337', 'chain 31337 mint address');
eq(mintAddressFor(782694), '0x0000000000000000000000000000000000782694', 'chain 782694 mint address');

// --- the hex trap: decimal digits, NOT the hex encoding -----------------
neq(mintAddressFor(4663), '0x0000000000000000000000000000000000001237', '4663 is decimal digits, not hex 0x1237');
neq(mintAddressFor(31337), '0x0000000000000000000000000000000000007a69', '31337 is decimal digits, not hex 0x7a69');
neq(mintAddressFor(782694), '0x00000000000000000000000000000000000bf166', '782694 is decimal digits, not hex 0xbf166');

// --- backward compatibility: the exported constant is the 4663 value ----
eq(DEFAULT_MINT_ADDRESS, '0x0000000000000000000000000000000000004663', 'DEFAULT_MINT_ADDRESS unchanged (4663 reference value)');
eq(DEFAULT_MINT_ADDRESS, mintAddressFor(4663), 'DEFAULT_MINT_ADDRESS == mintAddressFor(4663)');

// --- client derivation from the connected chain ID (stubbed provider) ---
function stubbedClient(chainId, opts = {}) {
  const client = new RtbnxhClient({ rpcUrl: 'http://127.0.0.1:1', ...opts });
  let queries = 0;
  client.provider = {
    getNetwork: async () => { queries++; return { chainId: BigInt(chainId), name: 'stub' }; },
  };
  return { client, queries: () => queries };
}

(async () => {
  for (const [chainId, expected] of [
    [4663, '0x0000000000000000000000000000000000004663'],
    [31337, '0x0000000000000000000000000000000000031337'],
    [782694, '0x0000000000000000000000000000000000782694'],
  ]) {
    const { client, queries } = stubbedClient(chainId);
    eq(client.mintAddress, null, `chain ${chainId}: no mint address assumed before connecting`);
    eq(await client.resolveMintAddress(), expected, `chain ${chainId}: derived mint address`);
    eq(await client.resolveMintAddress(), expected, `chain ${chainId}: derived mint address is cached`);
    eq(queries(), 1, `chain ${chainId}: chain ID queried once`);
  }

  // --- explicit override always wins ------------------------------------
  const override = '0x0000000000000000000000000000000000004663';
  const { client, queries } = stubbedClient(31337, { mintAddress: override });
  eq(await client.resolveMintAddress(), override, 'explicit mintAddress overrides derivation');
  eq(queries(), 0, 'override never queries the network');

  // --- invalid override is rejected at construction ----------------------
  assert.throws(
    () => new RtbnxhClient({ rpcUrl: 'http://127.0.0.1:1', mintAddress: '0x123' }),
    /not a valid address/,
    'invalid mintAddress override must throw'
  );
  passed++;
  console.log(`ok ${passed} - invalid mintAddress override rejected at construction`);

  console.log(`\n${passed} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
