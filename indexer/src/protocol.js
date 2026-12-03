// The inscription protocol rules, as implemented by Ordihood on Robinhood
// Chain (chain 4663) and adopted as the reference protocol for RTBNXH.
// Source: ~/workspace/research_notes/rtbnxh-evm-chain-20261201/ordihood-inscriptions.md
//
// CREATE    A successful tx with `to != null` whose calldata is a UTF-8 data
//           URI. Inscription id = creating tx hash. First owner = tx.to,
//           EXCEPT sends to the mint address (0x0000...4663), whose owner is
//           tx.from (MetaMask workaround; the Ordihood site's default).
// NUMBERING From #0, ascending (block number, then tx index within block).
// UNIQUE    SHA-256 of the exact calldata bytes; first occurrence wins,
//           byte-identical duplicates are invalid (ignored as inscriptions).
// TRANSFER  (EOA) A tx from the current owner whose calldata is exactly the
//           32-byte inscription id — or up to 64 ids concatenated for bulk.
//           Ids the sender does not own are ignored.
// TRANSFER  (contract) The current owner (a contract) emits
//           ordihood_protocol_Transfer(address indexed recipient,
//           bytes32 indexed inscriptionId). This is how the escrow market
//           moves pieces.
// METADATA  In-band data-URI parameters: ;name=...;parent=0x...;traits=...
//           plus JSON ops {"p":"ordihood","op":...} (collection / meta /
//           rhc-20). First write wins; this indexer records name/parent/
//           traits and the raw JSON op, but does not maintain collection or
//           token ledgers (out of scope for the reference build).
// SIZE      Our own protocol caps inscriptions at 65 KB of calldata. When
//           indexing Robinhood Chain for proof we run in MEASUREMENT MODE:
//           everything found is indexed and the size distribution reported.

import { createHash } from 'node:crypto';
import { ORDIHOOD_TRANSFER_TOPIC, SIZE_CAP_BYTES } from './chains.js';

export const MINT_ADDRESS = '0x0000000000000000000000000000000000004663';
export const DEAD_ADDRESS = '0x000000000000000000000000000000000000dead';
export const TRANSFER_TOPIC = ORDIHOOD_TRANSFER_TOPIC;
// Spec §3.5: MAX_PAYLOAD_BYTES = 65536, measured on the decoded payload.
// (An earlier build of this file wrote 65 * 1024 = 66560 — corrected to
// the spec value. On 4663 the cap is reported, never enforced.)
export const OUR_SIZE_CAP = SIZE_CAP_BYTES;

export function sha256Hex(buf) {
  return '0x' + createHash('sha256').update(buf).digest('hex');
}

export function hexToBuffer(hex) {
  return Buffer.from(hex.startsWith('0x') ? hex.slice(2) : hex, 'hex');
}

const DATA_PREFIX = Buffer.from('data:', 'ascii');

// Quick filter: does this calldata begin with a data URI?
export function looksLikeDataUri(inputBuf) {
  if (inputBuf.length < 6) return false;
  for (let i = 0; i < 5; i++) {
    let c = inputBuf[i];
    if (c >= 0x41 && c <= 0x5a) c += 0x20; // ASCII lowercase
    if (c !== DATA_PREFIX[i]) return false;
  }
  return true;
}

// Byte-level percent-decoding over an already-UTF-8-encoded payload string.
function percentDecodeToBuffer(str) {
  const raw = Buffer.from(str, 'utf8');
  const out = [];
  const isHex = (b) =>
    (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === 0x25 && i + 2 < raw.length + 0 && i + 2 <= raw.length - 1 && isHex(raw[i + 1]) && isHex(raw[i + 2])) {
      out.push(parseInt(raw.subarray(i + 1, i + 3).toString('ascii'), 16));
      i += 2;
    } else out.push(raw[i]);
  }
  return Buffer.from(out);
}

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export function classifyKind(mime) {
  if (mime === 'image/svg+xml') return 'svg';
  if (mime === 'text/html') return 'html';
  if (mime === 'application/json') return 'json';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('text/')) return 'text';
  return 'other';
}

// Parse calldata bytes as a data URI.
// Returns null if not a data URI, { malformed: reason } if it starts like
// one but is broken, otherwise the parsed inscription content.
export function parseDataUri(inputBuf) {
  if (!looksLikeDataUri(inputBuf)) return null;
  let str;
  try {
    str = new TextDecoder('utf-8', { fatal: true }).decode(inputBuf);
  } catch {
    return { malformed: 'calldata is not valid UTF-8' };
  }
  const comma = str.indexOf(',');
  if (comma < 0) return { malformed: 'data URI has no comma separator' };
  const header = str.slice(5, comma);
  const payloadStr = str.slice(comma + 1);
  const segments = header.split(';');
  const mime = (segments[0].trim().toLowerCase() || 'text/plain');
  let base64 = false;
  const params = {};
  for (const seg of segments.slice(1)) {
    if (seg.toLowerCase() === 'base64') base64 = true;
    else {
      const eq = seg.indexOf('=');
      if (eq > 0) {
        const k = seg.slice(0, eq);
        let v = seg.slice(eq + 1);
        try { v = decodeURIComponent(v); } catch { /* keep raw */ }
        params[k] = v;
      } else if (seg) params[seg] = '';
    }
  }
  let content;
  if (base64) {
    const cleaned = payloadStr.replace(/[\r\n]/g, '');
    if (!B64_RE.test(cleaned) || cleaned.length % 4 === 1)
      return { malformed: 'invalid base64 payload' };
    content = Buffer.from(cleaned, 'base64');
  } else {
    content = percentDecodeToBuffer(payloadStr);
  }
  let jsonOp = null;
  if (mime === 'application/json' || content[0] === 0x7b /* { */) {
    try {
      const obj = JSON.parse(content.toString('utf8'));
      if (obj && typeof obj === 'object' && typeof obj.p === 'string') jsonOp = obj;
    } catch { /* not JSON — fine */ }
  }
  return {
    mime,
    kind: classifyKind(mime),
    base64,
    params,
    paramsRaw: segments.slice(1).join(';'),
    content,
    jsonOp,
  };
}

// If the calldata is exactly N concatenated 32-byte ids (1..64), return the
// ids as lowercase hex tx-hash strings; otherwise null.
export function transferIds(inputBuf) {
  const n = inputBuf.length;
  if (n < 32 || n > 64 * 32 || n % 32 !== 0) return null;
  const ids = [];
  for (let off = 0; off < n; off += 32)
    ids.push('0x' + inputBuf.subarray(off, off + 32).toString('hex'));
  return ids;
}
