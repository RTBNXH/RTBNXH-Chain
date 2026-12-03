// Unit tests for the per-chain rule namespaces (src/chains.js).
//   node test/namespaces.js
//
// Covers: profile derivation per chain, the transfer-event topics
// (including a cross-check of the RTBNXH topic against the event the
// InscriptionMarket contract actually declares in its ABI), the §2
// mint-address pattern, and the RTBNXH spec-validity rules (§3.2,
// §3.5, §3.6) at their boundaries.

import { readFileSync } from 'node:fs';
import { keccak256Hex } from '../src/keccak.js';
import { parseDataUri } from '../src/protocol.js';
import {
  MIME_ALLOWLIST,
  ORDIHOOD_TRANSFER_TOPIC,
  RTBNXH_TRANSFER_TOPIC,
  SIZE_CAP_BYTES,
  chainProfile,
  defaultRpcUrl,
  mintAddressFor,
  normalizeMime,
  rtbnxhCreationViolation,
} from '../src/chains.js';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label); }
};
const eq = (a, b, label) => ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

console.log('— profiles —');
{
  const p = chainProfile(4663);
  eq(p.namespace, 'ordihood', '4663 -> ordihood namespace');
  eq(p.transferTopic, '0x46ec616d5e28529db8d5caf99aa53f62401cb29f69dfadf36a8936c7ff9946e8', 'ordihood topic matches the shipped verified value');
  eq(p.mintAddress, '0x0000000000000000000000000000000000004663', '4663 mint address');
  eq(p.sizeCapBytes, null, '4663 runs in measurement mode (no cap)');
  eq(p.enforceSpecValidity, false, '4663 does not enforce RTBNXH validity rules');
}
{
  const p = chainProfile(31337);
  eq(p.namespace, 'rtbnxh', '31337 -> rtbnxh namespace');
  eq(p.transferTopic, RTBNXH_TRANSFER_TOPIC, '31337 uses the rtbnxh event topic');
  eq(p.mintAddress, '0x0000000000000000000000000000000000031337', '31337 mint address follows the §2 pattern (decimal digits)');
  eq(p.sizeCapBytes, 65536, 'rtbnxh cap is 65,536 bytes (§3.5)');
  eq(p.enforceSpecValidity, true, 'rtbnxh enforces spec validity');
  eq(p.confirmations, 2, 'rtbnxh confirmation buffer is 2 (§2 FINALITY_DEPTH)');
}
{
  const p = chainProfile(782694);
  eq(p.namespace, 'rtbnxh', '782694 -> rtbnxh namespace');
  eq(p.mintAddress, '0x0000000000000000000000000000000000782694', '782694 mint address follows the §2 pattern (decimal digits)');
}
eq(chainProfile(4663, 'rtbnxh').namespace, 'rtbnxh', 'explicit --rules wins over the chain default');
eq(mintAddressFor(4663), '0x0000000000000000000000000000000000004663', 'mintAddressFor(4663)');
eq(SIZE_CAP_BYTES, 65536, 'SIZE_CAP_BYTES is the spec value 65536, not 65*1024');
eq(defaultRpcUrl(4663), 'https://rpc.mainnet.chain.robinhood.com', '4663 default RPC');
eq(defaultRpcUrl(782694), null, '782694 has no default RPC until deployment');

console.log('— event topic cross-check vs the market contract ABI —');
{
  eq(ORDIHOOD_TRANSFER_TOPIC, keccak256Hex('ordihood_protocol_Transfer(address,bytes32)'),
    'ordihood topic = keccak of the ordihood signature');
  const artifact = JSON.parse(readFileSync(
    new URL('../../contracts/market/artifacts/src/InscriptionMarket.sol/InscriptionMarket.json', import.meta.url),
    'utf8'));
  const ev = artifact.abi.find((e) => e.type === 'event' && e.name === 'rtbnxh_protocol_Transfer');
  ok(!!ev, 'InscriptionMarket ABI declares rtbnxh_protocol_Transfer');
  const sig = `${ev.name}(${ev.inputs.map((i) => i.type).join(',')})`;
  eq(sig, 'rtbnxh_protocol_Transfer(address,bytes32)', 'market event signature matches spec §4.3');
  eq(RTBNXH_TRANSFER_TOPIC, keccak256Hex(sig), 'indexer rtbnxh topic = keccak of the market event signature');
}

console.log('— RTBNXH creation validity (§3.2 / §3.5 / §3.6) —');
const violation = (uri) => rtbnxhCreationViolation(parseDataUri(Buffer.from(uri, 'utf8')));
{
  eq(violation('data:text/plain,Hello RTBNXH'), null, 'plain text is valid');
  eq(violation('data:text/html,<html>app</html>'), null, 'percent-encoded HTML app is valid (no base64 needed for text classes)');
  eq(violation('data:application/json,{"p":"rtbnxh","op":"collection"}'), null, 'JSON op is valid');
  ok(violation('data:application/pdf;base64,JVBERi0=')?.includes('allowlist'), 'application/pdf rejected by the §3.6 allowlist');
  ok(violation('data:image/png,iVBORw0KGgo=')?.includes('base64'), 'image without ;base64 rejected by §3.2');
  eq(violation('data:image/png;base64,iVBORw0KGgo='), null, 'base64 image is valid');
  eq(violation('data:audio/x-wav;base64,UklGRg=='), null, 'audio/x-wav accepted (normalized to audio/wav)');
  eq(normalizeMime('audio/x-wav'), 'audio/wav', 'normalizeMime maps audio/x-wav');
  ok(MIME_ALLOWLIST.has('audio/wav') && !MIME_ALLOWLIST.has('audio/x-wav'), 'allowlist holds normalized forms');
  const atCap = 'data:text/plain,' + 'a'.repeat(SIZE_CAP_BYTES);
  eq(violation(atCap), null, 'payload of exactly 65,536 decoded bytes is valid');
  const overCap = 'data:text/plain,' + 'a'.repeat(SIZE_CAP_BYTES + 1);
  ok(violation(overCap)?.includes('oversize'), 'payload of 65,537 decoded bytes is rejected as oversize');
  // The cap binds the DECODED payload, not the calldata: a base64 text
  // payload whose calldata is ~87 KB but decodes to exactly the cap is
  // valid.
  const b64 = 'data:text/plain;base64,' + Buffer.alloc(SIZE_CAP_BYTES, 0x61).toString('base64');
  ok(Buffer.byteLength(b64) > SIZE_CAP_BYTES, 'base64 fixture calldata exceeds the cap (sanity)');
  eq(violation(b64), null, 'base64 payload decoding to exactly the cap is valid despite larger calldata');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
