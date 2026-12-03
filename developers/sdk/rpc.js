'use strict';
/**
 * Internal RPC helpers.
 *
 * getTransactionCountLatest reads an account's nonce with the block tag
 * resolved BY THE NODE. This matters: ethers v6's JsonRpcProvider
 * resolves tags like "latest" against its own polled block-number cache
 * (4 s polling interval), so on a fast automining dev node a
 * provider.getTransactionCount(addr, 'latest') can return the count from
 * before your last transaction was mined — producing NONCE_EXPIRED on
 * the next send (observed against the local Hardhat devnet). A raw
 * provider.send() passes 'latest' through untouched and the node answers
 * with its current state.
 */
async function getTransactionCountLatest(provider, address) {
  if (provider && typeof provider.send === 'function') {
    try {
      const hex = await provider.send('eth_getTransactionCount', [address, 'latest']);
      return Number(BigInt(hex));
    } catch { /* fall through to the provider method */ }
  }
  return provider.getTransactionCount(address, 'latest');
}

module.exports = { getTransactionCountLatest };
