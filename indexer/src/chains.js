// Chain profiles: per-chain rule namespaces.
//
// The indexer speaks two rule namespaces, selected by chain:
//
//   ordihood  — chain 4663 (Robinhood Chain), the reference network. The
//               Ordihood rule set exactly as originally shipped: contract
//               transfers via the ordihood_protocol_Transfer event, mint
//               address 0x0000...4663, and NO size cap (measurement mode:
//               everything is indexed, sizes are reported — spec
//               divergence D3, deliberate for the reference network).
//
//   rtbnxh    — RTBNXH chains (31337 local simulation, 782694 public
//               testnet, and any future RTBNXH chain id). The protocol
//               spec (protocol/RTBNXH-INSCRIPTION-PROTOCOL-v1.md) as
//               written: contract transfers via the
//               rtbnxh_protocol_Transfer event (§4.3 — the event the
//               InscriptionMarket contract in contracts/market emits),
//               the 65,536-byte cap enforced on the DECODED payload
//               (§3.5), the §3.6 MIME allowlist, §3.2's base64
//               requirement for binary payloads, and the §4.1
//               mint-address exception applied to transfers as well as
//               creations. The mint address follows the §2 pattern: the
//               zero address with the chain ID in its final bytes (the
//               RTBNXH value is a launch parameter, TBD in the spec —
//               this pattern is the spec's own stated rule for deriving
//               it, and the profile records it as derived, not final).
//
// Divergence D1 (docs/phase6/standards.md) is closed by this split: each
// chain is indexed under its own event name, never a blended rule set.

import { keccak256Hex } from './keccak.js';

export const ORDIHOOD_CHAIN_ID = 4663;
export const LOCAL_CHAIN_ID = 31337;
export const TESTNET_CHAIN_ID = 782694;

export const ORDIHOOD_TRANSFER_TOPIC = keccak256Hex(
  'ordihood_protocol_Transfer(address,bytes32)'
);
export const RTBNXH_TRANSFER_TOPIC = keccak256Hex(
  'rtbnxh_protocol_Transfer(address,bytes32)'
);

// Spec §3.5: MAX_PAYLOAD_BYTES = 65536, measured on the decoded payload.
export const SIZE_CAP_BYTES = 65536;

// Spec §3.6 v1 MIME allowlist (normalized forms; audio/x-wav normalizes
// to audio/wav before lookup).
export const MIME_ALLOWLIST = new Set([
  'text/html',
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac',
  'text/plain', 'text/markdown',
  'application/json',
]);

export function normalizeMime(mime) {
  return mime === 'audio/x-wav' ? 'audio/wav' : mime;
}

// Spec §2 pattern: the zero address with the chain ID in its final
// bytes — as the §2 example shows, the chain ID's DECIMAL digits:
// chain 4663 uses 0x0000...4663 (4663 decimal is 0x1237 in hex; the
// address carries the decimal string, zero-padded to 40 characters).
export function mintAddressFor(chainId) {
  const dec = String(chainId);
  if (!/^[0-9]+$/.test(dec) || dec.length > 40)
    throw new Error(`chain id ${chainId} does not fit the mint-address pattern`);
  return '0x' + dec.padStart(40, '0');
}

// §3.2: for non-text MIME types, ;base64 is REQUIRED. The binary classes
// in §3.6 are Image and Audio; text/html, text/* and application/json
// are text-encodable (the platform's own inscribe flow percent-encodes
// HTML), so the requirement binds image/* and audio/* only.
export function requiresBase64(mime) {
  return mime.startsWith('image/') || mime.startsWith('audio/');
}

// Validate a parsed creation under the RTBNXH spec (§3.1 conditions 4-5
// and §3.2). Returns null when valid, otherwise the rejection reason.
// `parsed` is parseDataUri()'s success result.
export function rtbnxhCreationViolation(parsed) {
  const mime = normalizeMime(parsed.mime);
  if (!MIME_ALLOWLIST.has(mime))
    return `mime not in v1 allowlist (§3.6): ${parsed.mime}`;
  if (requiresBase64(mime) && !parsed.base64)
    return `non-text payload without ;base64 (§3.2): ${mime}`;
  if (parsed.content.length > SIZE_CAP_BYTES)
    return `oversize: decoded payload ${parsed.content.length} bytes exceeds ${SIZE_CAP_BYTES}-byte cap (§3.5)`;
  return null;
}

const PROFILES = {
  ordihood: (chainId) => ({
    chainId,
    namespace: 'ordihood',
    transferTopic: ORDIHOOD_TRANSFER_TOPIC,
    transferEvent: 'ordihood_protocol_Transfer(address,bytes32)',
    mintAddress: mintAddressFor(ORDIHOOD_CHAIN_ID),
    sizeCapBytes: null, // measurement mode (D3)
    enforceSpecValidity: false,
    transferMintException: false, // shipped 4663 behavior, preserved exactly
    confirmations: 2,
  }),
  rtbnxh: (chainId) => ({
    chainId,
    namespace: 'rtbnxh',
    transferTopic: RTBNXH_TRANSFER_TOPIC,
    transferEvent: 'rtbnxh_protocol_Transfer(address,bytes32)',
    mintAddress: mintAddressFor(chainId),
    sizeCapBytes: SIZE_CAP_BYTES,
    enforceSpecValidity: true,
    transferMintException: true, // spec §4.1, second paragraph
    confirmations: 2, // spec §2 FINALITY_DEPTH
  }),
};

// Default namespace for a chain id: 4663 is the Ordihood reference
// network; every other chain is indexed under the RTBNXH spec (the
// chains this indexer exists to serve). An explicit `rules` argument
// ('ordihood' | 'rtbnxh') always wins.
export function chainProfile(chainId, rules = null) {
  const ns = rules || (chainId === ORDIHOOD_CHAIN_ID ? 'ordihood' : 'rtbnxh');
  const make = PROFILES[ns];
  if (!make) throw new Error(`unknown rule namespace: ${ns}`);
  return make(chainId);
}

export function defaultRpcUrl(chainId) {
  if (chainId === ORDIHOOD_CHAIN_ID) return 'https://rpc.mainnet.chain.robinhood.com';
  if (chainId === LOCAL_CHAIN_ID) return 'http://127.0.0.1:8545';
  return null; // e.g. 782694: no public RPC exists until deployment
}
