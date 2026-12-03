'use strict';
/**
 * Protocol constants for RTBNXH — Inscription Protocol Specification v1.
 * Source of truth: ../protocol/RTBNXH-INSCRIPTION-PROTOCOL-v1.md (§2, §3.6).
 * Every value here is copied from the spec; where the spec marks a launch
 * parameter TBD, this file says so instead of inventing a value.
 */

/** §3.5 — hard cap on the DECODED payload of every inscription: 65 KB. */
const MAX_PAYLOAD_BYTES = 65536;

/** §2 — an inscription is final once this many blocks are built on its block. */
const FINALITY_DEPTH = 2;

/** §2 — maximum inscription IDs in one §4.2 bulk-transfer transaction. */
const MAX_BULK_TRANSFER = 64;

/** §2 / §6.1 — maximum collection name length, in characters. */
const MAX_NAME_CHARS = 64;

/** §2 / §8.1 — maximum declarable royalty, in basis points (2500 = 25%). */
const MAX_ROYALTY_BPS = 2500;

/** §2 / §4.4 — burning is a transfer to this address. */
const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';

/**
 * §4.1 mint-address exception: a creation/transfer addressed to the mint
 * address is owned by its SENDER. Per spec §2, the mint address is the
 * zero address with the chain ID in its final bytes — as the §2 example
 * shows, the chain ID's DECIMAL digits: chain 4663 uses 0x0000...4663
 * (4663 decimal is 0x1237 in hex; the address carries the decimal string,
 * zero-padded to 40 characters). This mirrors the reference indexer's
 * derivation (indexer/src/chains.js, mintAddressFor) exactly.
 *
 * The spec marks the RTBNXH mint address itself TBD at launch (a launch
 * parameter); this derivation is the spec's own stated rule for it.
 */
function mintAddressFor(chainId) {
  const dec = String(chainId);
  if (!/^[0-9]+$/.test(dec) || dec.length > 40)
    throw new Error(`rtbnxh-sdk: chain id ${chainId} does not fit the mint-address pattern`);
  return '0x' + dec.padStart(40, '0');
}

/**
 * The mint address of the 4663 reference network — mintAddressFor(4663).
 * Kept for callers configured for that network. RtbnxhClient does NOT
 * default to this value: it derives the mint address from the chain it
 * actually connects to (see client.js), because on any other chain this
 * constant would silently misattribute first ownership (§4.1).
 */
const DEFAULT_MINT_ADDRESS = mintAddressFor(4663);

/** §3.6 — v1 content-type allowlist (normalized MIME types). */
const ALLOWED_MIME_TYPES = new Set([
  'text/html',
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac',
  'text/plain', 'text/markdown',
  'application/json',
]);

/** MIME types whose payload is not text: §3.2 REQUIRES `;base64` for these. */
const BINARY_MIME_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac',
]);

/** §9.1 — a tick, after lowercasing, must match this. Canonical form is lowercase. */
const TICK_PATTERN = /^[a-z0-9_]{1,32}$/;

/** §4.3 — the contract-transfer event (name as indexers match it). */
const PROTOCOL_TRANSFER_EVENT = 'rtbnxh_protocol_Transfer(address,bytes32)';

module.exports = {
  MAX_PAYLOAD_BYTES,
  FINALITY_DEPTH,
  MAX_BULK_TRANSFER,
  MAX_NAME_CHARS,
  MAX_ROYALTY_BPS,
  BURN_ADDRESS,
  mintAddressFor,
  DEFAULT_MINT_ADDRESS,
  ALLOWED_MIME_TYPES,
  BINARY_MIME_TYPES,
  TICK_PATTERN,
  PROTOCOL_TRANSFER_EVENT,
};
