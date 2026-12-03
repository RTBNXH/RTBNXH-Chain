'use strict';
/**
 * @rtbnxh/sdk (local) — JavaScript SDK for RTBNXH, the Arbitrum Orbit
 * inscription network (ETH gas). Protocol: RTBNXH Inscription Protocol v1.
 *
 *   const { RtbnxhClient } = require('./sdk');
 *   const client = new RtbnxhClient({ rpcUrl: 'http://127.0.0.1:8545', privateKey: DEV_KEY });
 *   const { inscriptionId } = await client.inscribe('<h1>hello</h1>', { mime: 'text/html' });
 *
 * The chain ID is NOT final. Examples in ../examples run against the local
 * devnet (chain ID 31337 — a labeled placeholder). Never invent a
 * production chain ID or RPC domain; configure YOUR_CHAIN_ID / YOUR_RPC_URL
 * when a real network exists.
 */
const constants = require('./constants');
const inscriptions = require('./inscriptions');
const { RtbnxhClient } = require('./client');
const { IndexerClient, IndexerError } = require('./indexer');
const { MarketClient } = require('./market');
const { RegistryClient } = require('./registry');

module.exports = {
  ...constants,
  inscriptions,
  RtbnxhClient,
  IndexerClient,
  IndexerError,
  MarketClient,
  RegistryClient,
};
